/** playdesc-logotypen: mörk variant i ljust läge, vit variant i mörkt läge. */
export function BrandLogo({ height = 28, className }: { height?: number; className?: string }) {
  const width = Math.round((height * 218) / 60);
  return (
    <span className={`brand-logo ${className ?? ''}`} style={{ height, width }}>
      <img src="/brand/playdesc-logo.svg" alt="playdesc" width={width} height={height} className="brand-light" />
      <img src="/brand/playdesc-logo-white.svg" alt="" aria-hidden="true" width={width} height={height} className="brand-dark" />
    </span>
  );
}
