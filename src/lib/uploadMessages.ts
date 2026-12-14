// Plain-language messages for a selfie upload that did not succeed, and whether the already-prepared photo can simply be sent again. Raw backend text is never shown for
// server or network faults; the server's own wording is used only for the 422 "this photo was not acceptable" case, which is written for customers.
export type UploadOutcome = { message: string; keepPhoto: boolean };

type ErrLike = { status?: number; message?: string } | null | undefined;

export function describeSelfieFailure(err: unknown, isApiError: (e: unknown) => boolean): UploadOutcome {
  const e = err as ErrLike;
  if (isApiError(err) && typeof e?.status === "number") {
    if (e.status === 413) return { message: "That photo is too large. Please take it again.", keepPhoto: false };
    if (e.status === 422 || e.status === 400) return { message: e.message && e.message.length < 200 ? e.message : "We couldn't verify your photo. Please take it again in good light, facing the camera.", keepPhoto: false };
    if (e.status === 429) return { message: "Too many tries just now. Please wait a few minutes and try again.", keepPhoto: true };
    if (e.status === 401) return { message: "Your session has ended. Please sign in again to continue.", keepPhoto: false };
    return { message: "We couldn't verify your photo right now. Please try again.", keepPhoto: true };
  }
  return { message: "Unable to upload. Please check your connection and try again.", keepPhoto: true };       // no response at all: the network
}
