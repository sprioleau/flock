/*
  The empty state's picture of how Flows works, as one short loop: a prompt
  runs, its wires light up, two image nodes run and fill in, then both
  images drop into an email. It borrows the canvas's own look (dashed
  wires, the bold run outline, port colors) so the real thing feels
  familiar. Motion lives in flows.css and stops for reduced motion.
*/
export function FlowsIntroAnimation() {
  return (
    <svg
      viewBox="0 0 720 300"
      className="flows-intro h-auto w-full max-w-2xl"
      role="img"
      aria-label="A prompt node feeds two image nodes, which make two images that land in an email"
    >
      {/* Wires from the prompt to each image node. */}
      <path className="flows-intro-wire" d="M190 150 C 225 150, 225 80, 260 80" />
      <path className="flows-intro-wire" d="M190 150 C 225 150, 225 220, 260 220" />
      {/* Wires from each image into the email. */}
      <path className="flows-intro-wire flows-intro-wire-late" d="M410 80 C 450 80, 450 92, 490 92" />
      <path className="flows-intro-wire flows-intro-wire-late" d="M410 220 C 450 220, 450 208, 490 208" />

      {/* Prompt node */}
      <g>
        <rect className="flows-intro-node flows-intro-run-prompt" x="20" y="100" width="170" height="100" rx="10" style={{ ["--accent" as string]: "var(--flow-text)" }} />
        <circle cx="40" cy="122" r="5" fill="var(--flow-text)" />
        <text x="52" y="126" className="flows-intro-label">Prompt</text>
        <rect x="36" y="142" width="138" height="8" rx="4" className="flows-intro-line" />
        <rect x="36" y="158" width="110" height="8" rx="4" className="flows-intro-line" />
        <rect x="36" y="174" width="80" height="8" rx="4" className="flows-intro-line" />
        <circle cx="190" cy="150" r="5" className="flows-intro-port" style={{ stroke: "var(--flow-text)" }} />
      </g>

      {/* Two image nodes */}
      {[
        { y: 30, scene: "a" },
        { y: 170, scene: "b" },
      ].map(({ y, scene }) => (
        <g key={scene}>
          <rect className={`flows-intro-node flows-intro-run-image-${scene}`} x="260" y={y} width="150" height="100" rx="10" style={{ ["--accent" as string]: "var(--flow-image)" }} />
          <circle cx="280" cy={y + 18} r="5" fill="var(--flow-image)" />
          <text x="292" y={y + 22} className="flows-intro-label">Image</text>
          <rect x="274" y={y + 34} width="122" height="54" rx="6" className="flows-intro-slot" />
          <g className={`flows-intro-picture flows-intro-picture-${scene}`}>
            <IntroScene x={274} y={y + 34} width={122} height={54} variant={scene} />
          </g>
          <circle cx="260" cy={y + 50} r="5" className="flows-intro-port" style={{ stroke: "var(--flow-text)" }} />
          <circle cx="410" cy={y + 50} r="5" className="flows-intro-port" style={{ stroke: "var(--flow-image)" }} />
        </g>
      ))}

      {/* The email the images land in */}
      <g>
        <rect x="490" y="20" width="210" height="260" rx="10" className="flows-intro-email" />
        <rect x="506" y="36" width="60" height="8" rx="4" className="flows-intro-line" />
        <rect x="506" y="54" width="178" height="76" rx="6" className="flows-intro-slot" />
        <g className="flows-intro-landed flows-intro-landed-a">
          <IntroScene x={506} y={54} width={178} height={76} variant="a" />
        </g>
        <rect x="506" y="140" width="150" height="8" rx="4" className="flows-intro-line" />
        <rect x="506" y="154" width="120" height="8" rx="4" className="flows-intro-line" />
        <rect x="506" y="172" width="178" height="60" rx="6" className="flows-intro-slot" />
        <g className="flows-intro-landed flows-intro-landed-b">
          <IntroScene x={506} y={172} width={178} height={60} variant="b" />
        </g>
        <rect x="506" y="244" width="72" height="22" rx="11" fill="var(--primary)" opacity="0.85" />
      </g>
    </svg>
  );
}

/*
  A tiny stand-in picture: a sky, a sun and hills, tinted from the image
  port color so it suits both themes.
*/
function IntroScene({
  x,
  y,
  width,
  height,
  variant,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  variant: string;
}) {
  const isFirst = variant === "a";
  const sky = isFirst ? "color-mix(in oklch, var(--flow-image) 35%, var(--card))" : "color-mix(in oklch, var(--flow-brand) 35%, var(--card))";
  const hill = isFirst ? "color-mix(in oklch, var(--flow-image) 75%, var(--card))" : "color-mix(in oklch, var(--flow-text) 65%, var(--card))";
  return (
    <svg x={x} y={y} width={width} height={height} viewBox="0 0 120 60" preserveAspectRatio="xMidYMid slice">
      <rect width="120" height="60" rx="5" style={{ fill: sky }} />
      <circle cx={isFirst ? 90 : 28} cy="18" r="8" style={{ fill: "var(--flow-brand)" }} opacity="0.9" />
      <path d={isFirst ? "M0 60 L35 26 L60 48 L82 30 L120 60 Z" : "M0 60 Q 30 30 60 46 T 120 40 L120 60 Z"} style={{ fill: hill }} />
    </svg>
  );
}
