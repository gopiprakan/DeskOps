import {describe,it,expect} from "vitest";
import {validSignature,MAX_BYTES} from "./attachment-storage";
describe("attachment content validation",()=>{
 it("recognizes supported signatures",()=>{expect(validSignature(Buffer.from("%PDF-1.7"),"application/pdf")).toBe(true);expect(validSignature(Buffer.from([255,216,255]),"image/jpeg")).toBe(true);expect(validSignature(Buffer.from([137,80,78,71,13,10,26,10]),"image/png")).toBe(true);});
 it("rejects spoofed and truncated signatures",()=>{expect(validSignature(Buffer.from("hello"),"image/png")).toBe(false);expect(validSignature(Buffer.from("%PDF-1.7"),"image/jpeg")).toBe(false);expect(validSignature(Buffer.from([255,216]),"image/jpeg")).toBe(false);});
 it("sets a ten MiB limit",()=>expect(MAX_BYTES).toBe(10485760));
});
