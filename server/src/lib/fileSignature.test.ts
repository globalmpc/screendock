import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  sniffVideo,
  sniffImage,
  allowedVideoType,
  safeServedType,
  peekStream,
} from "./fileSignature.js";

const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 2, 3, 4, 5, 6, 7, 8]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypisom"), Buffer.alloc(4)]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF = Buffer.from("GIF89a......");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]);
const EXE = Buffer.from("MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00", "latin1");
const HTML = Buffer.from("<!doctype html><script>");
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">');

test("sniffVideo: WebM and MP4 only", () => {
  assert.equal(sniffVideo(WEBM), "video/webm");
  assert.equal(sniffVideo(MP4), "video/mp4");
  for (const other of [EXE, HTML, ZIP, PNG, Buffer.alloc(0), Buffer.from([0x1a])]) {
    assert.equal(sniffVideo(other), null);
  }
});

test("sniffImage: PNG, JPEG, GIF, WebP; never SVG, HTML or programs", () => {
  assert.equal(sniffImage(PNG), "image/png");
  assert.equal(sniffImage(JPEG), "image/jpeg");
  assert.equal(sniffImage(GIF), "image/gif");
  assert.equal(sniffImage(WEBP), "image/webp");
  for (const other of [SVG, HTML, EXE, ZIP, WEBM, Buffer.alloc(0)]) {
    assert.equal(sniffImage(other), null);
  }
});

test("allowedVideoType: codecs dropped, anything else refused", () => {
  assert.equal(allowedVideoType("video/webm;codecs=vp9,opus"), "video/webm");
  assert.equal(allowedVideoType(" Video/MP4 "), "video/mp4");
  for (const bad of ["text/html", "application/x-msdownload", "image/svg+xml", "", undefined, 5]) {
    assert.equal(allowedVideoType(bad), null);
  }
});

test("safeServedType: media types pass, the rest become a plain download", () => {
  assert.equal(safeServedType("video/webm"), "video/webm");
  assert.equal(safeServedType("video/mp4; charset=x"), "video/mp4");
  for (const bad of ["text/html", "image/svg+xml", "application/javascript", null, undefined, ""]) {
    assert.equal(safeServedType(bad), "application/octet-stream");
  }
});

test("peekStream: the head is read and the stream still yields every byte", async () => {
  const parts = [Buffer.from([0x1a, 0x45]), Buffer.from([0xdf, 0xa3, 1, 2]), Buffer.alloc(20, 7), Buffer.from("end")];
  const { head, stream } = await peekStream(Readable.from(parts), 16);
  assert.equal(head.length, 16);
  assert.equal(sniffVideo(head), "video/webm");
  const all: Buffer[] = [];
  for await (const chunk of stream) all.push(chunk as Buffer);
  assert.deepEqual(Buffer.concat(all), Buffer.concat(parts));
});

test("peekStream: a stream shorter than the head", async () => {
  const { head, stream } = await peekStream(Readable.from([Buffer.from("MZ")]), 16);
  assert.equal(head.toString(), "MZ");
  const all: Buffer[] = [];
  for await (const chunk of stream) all.push(chunk as Buffer);
  assert.equal(Buffer.concat(all).toString(), "MZ");
});
