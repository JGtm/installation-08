// wrap.cpp — pont extern "C" entre cgo et Kraken_Decompress (linkage C++,
// défini dans kraken.cpp). Décodeur Oodle clean-room (ooz, Powzix, GPLv3).
// The decompressor's C++ symbols live in namespace it3d_ooz and the bridge is named
// it3d_ooz_decompress: a host program may link this copy next to the published
// files-reader module, which compiles the same sources, and identical external
// symbols would clash at link time.
#include "ooz_compat.h"

// Déclaration (le corps est dans kraken.cpp).
namespace it3d_ooz {
int Kraken_Decompress(const byte *src, size_t src_len, byte *dst, size_t dst_len);
}

extern "C" int it3d_ooz_decompress(const unsigned char *src, long src_len,
                                   unsigned char *dst, long dst_len) {
	return it3d_ooz::Kraken_Decompress((const byte *)src, (size_t)src_len,
	                         (byte *)dst, (size_t)dst_len);
}
