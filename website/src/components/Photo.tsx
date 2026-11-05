import { useState } from "react";

// A photograph slot. The image stays invisible until it has actually loaded,
// so the brand-toned panel behind it (set by the parent's CSS) shows if the
// file is missing — never a broken-image icon or stray alt text. Photos live
// in website/public/images/.
export function Photo({
  src,
  alt,
  className,
  eager = false,
}: {
  src: string;
  alt: string;
  className?: string;
  eager?: boolean;
}) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  if (state === "failed") return null;
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      style={{ opacity: state === "loaded" ? 1 : 0 }}
      onLoad={() => setState("loaded")}
      onError={() => setState("failed")}
    />
  );
}
