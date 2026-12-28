// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// update_signer.go — who may update this copy (self_update.go). The release's SHA-256 comes from
// the same place as the file, so it proves the download is whole and nothing about who made it.
// The Windows signature does: a signed copy installs only an update signed by the same signer. An
// unsigned copy (a release before signing, a private build) has no signer to compare and updates
// as before, so the check protects from the first signed release on.
//
// The signing service (Azure Artifact Signing, tools/sign.ps1) issues a new certificate every day,
// so certificates and their keys are never compared. What lasts is the subject, the name the
// service validated, and the certificate profile's own id; either one matching is the same signer.
// Changing both at once cuts signed copies off from updating in place: docs/RELEASING.md, "If the
// signer changes".

package main

import (
	"crypto/x509"
	"errors"
	"fmt"
	"strings"
)

// codeSigner is who signed a program file.
type codeSigner struct {
	Name    string // the certificate's common name, for messages
	Subject string // the whole validated name
	Profile string // Artifact Signing's id of the certificate profile; "" for another issuer
}

// Artifact Signing puts the profile's id among the certificate's extended key usages, under
// profileOIDPrefix (learn.microsoft.com/azure/artifact-signing/concept-certificate-management).
// publicTrustOID is under it too, and is the same in everybody's certificates.
const (
	profileOIDPrefix = "1.3.6.1.4.1.311.97."
	publicTrustOID   = "1.3.6.1.4.1.311.97.1.0"
)

// codeSignerOf reads the signer from a signing certificate.
func codeSignerOf(cert *x509.Certificate) codeSigner {
	s := codeSigner{Name: cert.Subject.CommonName, Subject: cert.Subject.String()}
	for _, usage := range cert.UnknownExtKeyUsage {
		if id := usage.String(); strings.HasPrefix(id, profileOIDPrefix) && id != publicTrustOID {
			s.Profile = id
		}
	}
	return s
}

// same reports whether two signers are one.
func (s codeSigner) same(other codeSigner) bool {
	return (s.Subject != "" && s.Subject == other.Subject) || (s.Profile != "" && s.Profile == other.Profile)
}

// errNotSigned is a file without a signature.
var errNotSigned = errors.New("not signed")

// refusedUpdate is a downloaded update this copy must not install, and why. The dialog then
// offers no link to the same file.
type refusedUpdate struct{ reason string }

func (r refusedUpdate) Error() string { return r.reason }

// checkUpdateSigner fails unless the program file running may be replaced by the file update.
// signer reads a file's signer (fileSigner in the app); its second argument asks for the
// certificate's revocation too.
func checkUpdateSigner(signer func(path string, revoked bool) (codeSigner, error), running, update string) error {
	own, err := signer(running, false)
	if errors.Is(err, errNotSigned) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("this copy's own signature is not valid: %w", err)
	}
	next, err := signer(update, true)
	if errors.Is(err, errNotSigned) {
		return refusedUpdate{"the update is not signed"}
	}
	if err != nil {
		return refusedUpdate{"the update's signature is not valid: " + err.Error()}
	}
	if !own.same(next) {
		return refusedUpdate{fmt.Sprintf("the update is signed by %q, not by %q", next.Name, own.Name)}
	}
	return nil
}
