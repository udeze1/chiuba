import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { prepareImage, type DecodedImage, type ImageEngine, type PreparedImage } from "./imagePrep";

// The real image engine (expo-image-manipulator, SDK 58). Kept apart from imagePrep.ts so the sizing/retry logic stays testable without a phone.
type Ref = DecodedImage & { saveAsync: (o: { format: SaveFormat; compress: number; base64: boolean }) => Promise<{ uri: string; width: number; height: number; base64?: string }> };
export const expoEngine: ImageEngine<Ref> = {
  load: (uri) => ImageManipulator.manipulate(uri).renderAsync() as unknown as Promise<Ref>,   // decoded once; orientation is applied by the native decoder
  resize: (img, size) => ImageManipulator.manipulate(img as never).resize(size).renderAsync() as unknown as Promise<Ref>,
  async saveJpeg(img, compress) {
    const r = await img.saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
    if (!r.base64) throw new Error("no image data");
    return { uri: r.uri, width: r.width, height: r.height, base64: r.base64 };
  },
};

/** The selfie used for the liveness check. */
export const prepareSelfie = (uri: string): Promise<PreparedImage> => prepareImage(uri, expoEngine);
