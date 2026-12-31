// How a page hands the app the address of a pressed image. Paseo drops a message over 4 MB, and an
// embedded image is its own address, so a long one is sent in pieces.

/** Characters per message: under the limit even if JSON has to escape every one. */
export const IMAGE_CHUNK = 512 * 1024;
/** How many of a page's images the viewer steps through. */
export const MAX_GALLERY = 100;
/** Longer addresses are refused. More than a page of 10 MiB can hold. */
export const MAX_IMAGE_SRC = 16 * 1024 * 1024;
