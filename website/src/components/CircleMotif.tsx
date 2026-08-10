// Original abstract motif for Group Savings — a ring of members with one
// highlighted, evoking a rotating group without exposing any internal
// product/scoring terminology. Pure decoration kept intentionally simple.
export function CircleMotif({ size = 220 }: { size?: number }) {
  const radius = 78;
  const center = 100;
  const nodeCount = 8;
  const nodes = Array.from({ length: nodeCount }, (_, i) => {
    const angle = (i / nodeCount) * Math.PI * 2 - Math.PI / 2;
    return {
      x: center + radius * Math.cos(angle),
      y: center + radius * Math.sin(angle),
      highlighted: i === 0,
    };
  });

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 200 200"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="A group of people saving together in a rotating circle"
    >
      <circle
        cx={center}
        cy={center}
        r={radius}
        strokeWidth="1.5"
        strokeDasharray="2 8"
        fill="none"
        style={{ stroke: "var(--chiuba-green-border)" }}
      />
      {nodes.map((n, i) => (
        <circle
          key={i}
          cx={n.x}
          cy={n.y}
          r={n.highlighted ? 9 : 6}
          opacity={n.highlighted ? 1 : 0.55}
          style={{ fill: n.highlighted ? "var(--chiuba-gold)" : "var(--chiuba-green)" }}
        />
      ))}
    </svg>
  );
}
