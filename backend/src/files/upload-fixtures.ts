/**
 * Upload fixtures for the file and attachment tests.
 *
 * The server validates bytes, not just names: an accepted file's first bytes
 * must carry the magic prefix of its allowlisted extension, and its declared
 * content type must match that extension's family. A fixture that fabricates
 * plain text under a `.png` name is rejected as `TYPE_MISMATCH`, so every
 * suite that posts a file builds it here instead of inventing bytes. Rejection
 * cases (an executable name, an over-limit size, an empty body) stay explicit
 * in the tests that exercise them.
 */

import type { UploadedFile } from "../storage/s3";

/** Real magic-byte prefixes for each accepted extension; tests need only the prefix. */
const MAGIC_BYTES_BY_EXTENSION: Record<string, number[]> = {
	png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
	jpg: [0xff, 0xd8, 0xff],
	jpeg: [0xff, 0xd8, 0xff],
	gif: [0x47, 0x49, 0x46, 0x38],
	webp: [0x52, 0x49, 0x46, 0x46],
	bmp: [0x42, 0x4d],
	tiff: [0x49, 0x49, 0x2a, 0x00],
	pdf: [0x25, 0x50, 0x44, 0x46],
	doc: [0xd0, 0xcf, 0x11, 0xe0],
	docx: [0x50, 0x4b, 0x03, 0x04],
	xls: [0xd0, 0xcf, 0x11, 0xe0],
	xlsx: [0x50, 0x4b, 0x03, 0x04],
	ppt: [0xd0, 0xcf, 0x11, 0xe0],
	pptx: [0x50, 0x4b, 0x03, 0x04],
	zip: [0x50, 0x4b, 0x03, 0x04],
	gz: [0x1f, 0x8b],
	// Media/audio: the full leading bytes the validator checks (the `ftyp`
	// box sits at offset 4, RIFF chunk ids at offset 8).
	mp4: [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70],
	m4v: [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70],
	m4a: [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70],
	mov: [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70],
	webm: [0x1a, 0x45, 0xdf, 0xa3],
	weba: [0x1a, 0x45, 0xdf, 0xa3],
	mkv: [0x1a, 0x45, 0xdf, 0xa3],
	avi: [0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20],
	mp3: [0x49, 0x44, 0x33],
	wav: [0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45],
	ogg: [0x4f, 0x67, 0x67, 0x53],
	oga: [0x4f, 0x67, 0x67, 0x53],
	aac: [0xff, 0xf1],
	flac: [0x66, 0x4c, 0x61, 0x43],
	txt: [],
	csv: [],
	tsv: [],
	md: [],
	log: [],
	json: [],
	xml: [],
};

/** The lower-case extension of a fixture's file name, or `""` when it has none. */
export function extensionOfTest(fileName: string): string {
	const dot = fileName.lastIndexOf(".");
	if (dot <= 0) return "";
	return fileName.slice(dot + 1).toLowerCase();
}

/** The magic-byte prefix an accepted fixture of this extension must start with. */
export function magicBytesOf(extension: string): Uint8Array {
	return new Uint8Array(MAGIC_BYTES_BY_EXTENSION[extension] ?? []);
}

/** Real prefix bytes padded with zeros, for building a `File`/`FormData` body. */
export function fixtureBytes(name: string, size = 16): Uint8Array {
	const prefix = magicBytesOf(extensionOfTest(name));
	const bytes = new Uint8Array(Math.max(size, prefix.length));
	bytes.set(prefix);
	return bytes;
}

/**
 * A file the upload validator accepts: its declared type matches its
 * extension's family, its bytes start with that extension's real prefix, and
 * it is zero-padded to the requested size. Use only where the extension has a
 * known prefix; the rejection tests build their own deliberately wrong bytes.
 */
export function fakeFile(
	name: string,
	type: string,
	size: number,
): UploadedFile {
	const bytes = fixtureBytes(name, size);
	return {
		name,
		type,
		size,
		arrayBuffer: async () => bytes.buffer as ArrayBuffer,
	};
}
