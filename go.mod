module github.com/llampwall/infinite-theater-3d

go 1.26.11

require (
	github.com/JGtm/halo-infinite-film-decoder v1.3.6
	github.com/webview/webview_go v0.0.0-20240831120633-6173450d4dd6
	github.com/woozymasta/bcn v0.7.0
	golang.org/x/sys v0.49.0
)

require github.com/klauspost/compress v1.20.2 // indirect

replace github.com/JGtm/halo-infinite-film-decoder => ./third_party/film-decoder

replace github.com/webview/webview_go => ./third_party/webview_go
