// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// update_signer_windows.go — reads a program file's Authenticode signer through WinVerifyTrust,
// the check Windows itself makes. The certificate is taken from the state of that same
// verification, never by a second look at the file.

package main

import (
	"crypto/x509"
	"errors"
	"fmt"
	"slices"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modwintrust                = windows.NewLazySystemDLL("wintrust.dll")
	procProvDataFromStateData  = modwintrust.NewProc("WTHelperProvDataFromStateData")
	procGetProvSignerFromChain = modwintrust.NewProc("WTHelperGetProvSignerFromChain")
	procGetProvCertFromChain   = modwintrust.NewProc("WTHelperGetProvCertFromChain")
)

var errNoSignerInSignature = errors.New("the signature names no signer")

// What WinVerifyTrust answers for a file without a signature (the last two: a file of a kind that
// carries none), and for a revocation list it could not reach.
var (
	unsignedCodes          = []windows.Handle{windows.TRUST_E_NOSIGNATURE, windows.TRUST_E_SUBJECT_FORM_UNKNOWN, windows.TRUST_E_PROVIDER_UNKNOWN}
	revocationOfflineCodes = []windows.Handle{windows.CRYPT_E_NO_REVOCATION_CHECK, windows.CRYPT_E_REVOCATION_OFFLINE}
)

func isTrustCode(err error, codes []windows.Handle) bool {
	return slices.ContainsFunc(codes, func(c windows.Handle) bool { return errors.Is(err, windows.Errno(c)) })
}

// cryptProviderCert is the head of wintrust.h's CRYPT_PROVIDER_CERT.
type cryptProviderCert struct {
	size uint32
	cert *windows.CertContext
}

// fileSigner verifies the signature embedded in the file at path and answers its signer:
// errNotSigned without one, any other error when Windows does not accept it. With revoked, a
// revoked certificate is an error too; a revocation list that cannot be reached is not.
func fileSigner(path string, revoked bool) (codeSigner, error) {
	s, err := verifiedSigner(path, revoked)
	if revoked && isTrustCode(err, revocationOfflineCodes) {
		return verifiedSigner(path, false)
	}
	return s, err
}

func verifiedSigner(path string, revoked bool) (codeSigner, error) {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return codeSigner{}, err
	}
	file := windows.WinTrustFileInfo{FilePath: name}
	file.Size = uint32(unsafe.Sizeof(file))
	data := windows.WinTrustData{
		UIChoice:                        windows.WTD_UI_NONE,
		RevocationChecks:                windows.WTD_REVOKE_NONE,
		UnionChoice:                     windows.WTD_CHOICE_FILE,
		FileOrCatalogOrBlobOrSgnrOrCert: unsafe.Pointer(&file),
		StateAction:                     windows.WTD_STATEACTION_VERIFY,
		ProvFlags:                       windows.WTD_DISABLE_MD2_MD4,
	}
	data.Size = uint32(unsafe.Sizeof(data))
	if revoked {
		data.RevocationChecks = windows.WTD_REVOKE_WHOLECHAIN
		data.ProvFlags |= windows.WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT
	}
	action := windows.WINTRUST_ACTION_GENERIC_VERIFY_V2
	verr := windows.WinVerifyTrustEx(windows.InvalidHWND, &action, &data)
	defer func() {
		data.StateAction = windows.WTD_STATEACTION_CLOSE
		_ = windows.WinVerifyTrustEx(windows.InvalidHWND, &action, &data)
	}()
	if isTrustCode(verr, unsignedCodes) {
		return codeSigner{}, errNotSigned
	}
	if verr != nil {
		return codeSigner{}, verr
	}
	cert, err := stateSigner(data.StateData)
	if err != nil {
		return codeSigner{}, err
	}
	return codeSignerOf(cert), nil
}

// stateSigner is the signing certificate of a verification still open (its state data).
func stateSigner(state windows.Handle) (*x509.Certificate, error) {
	prov, _, _ := procProvDataFromStateData.Call(uintptr(state))
	if prov == 0 {
		return nil, errNoSignerInSignature
	}
	sgnr, _, _ := procGetProvSignerFromChain.Call(prov, 0, 0, 0)
	if sgnr == 0 {
		return nil, errNoSignerInSignature
	}
	entry, _, _ := procGetProvCertFromChain.Call(sgnr, 0)
	if entry == 0 {
		return nil, errNoSignerInSignature
	}
	// Windows owns this memory until the state is closed: the certificate is copied out of it.
	provCert := *(**cryptProviderCert)(unsafe.Pointer(&entry))
	if provCert.cert == nil || provCert.cert.EncodedCert == nil {
		return nil, errNoSignerInSignature
	}
	der := append([]byte(nil), unsafe.Slice(provCert.cert.EncodedCert, provCert.cert.Length)...)
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, fmt.Errorf("read the signer's certificate: %w", err)
	}
	return cert, nil
}
