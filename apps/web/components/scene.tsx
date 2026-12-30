/** A simple drawn picture for each kind of place, used instead of photos. The id changes the sky a little. */
const SKY = [['#ffd9a0', '#ff9b71'], ['#bfe6f2', '#6fbfd6'], ['#ffc9b8', '#e98aa0'], ['#cfe8d8', '#7fc4b2']];

export function Scene({ kind, id, className = '' }: { kind: string; id: string; className?: string }) {
  const n = [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  const [top, low] = SKY[n % SKY.length]!;
  const sun = 50 + (n % 5) * 50;
  return (
    <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      <defs><linearGradient id={`s${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={low} /><stop offset="1" stopColor={top} /></linearGradient></defs>
      <rect width="320" height="200" fill={`url(#s${id})`} />
      <circle cx={sun} cy="62" r="24" fill="#fff6dc" />
      {kind === 'beach' && <><rect y="118" width="320" height="50" fill="#1b8fa8" /><path d="M0 132q20-7 40 0t40 0 40 0 40 0 40 0 40 0 40 0 40 0v6H0z" fill="#58b9cb" /><path d="M0 160q90-24 320 2v38H0z" fill="#f4d9a2" /><path d="M252 172q-8-46 6-84" stroke="#7a4b2a" strokeWidth="7" fill="none" /><path d="M258 88q-34-14-50 8 26-8 50-8zm0 0q30-20 48 0-26-4-48 0zm0 0q-14-30-38-26 24 6 38 26zm0 0q10-28 34-28-22 8-34 28zm0 0q-6 20-26 30 8-20 26-30z" fill="#1f6b4a" /></>}
      {kind === 'hills' && <><path d="M0 140 70 74l52 50 62-72 136 96v52H0z" fill="#5b8f86" /><path d="M0 160q80-46 170-14t150-14v68H0z" fill="#2f7d5b" /><path d="M0 182q90-34 180-10t140-8v36H0z" fill="#1f5f45" /><g><path d="M206 146h46v26h-46z" fill="#f6e7cf" /><path d="m200 148 29-22 29 22z" fill="#9b3f2a" /><path d="M223 156h11v16h-11z" fill="#5a3620" /></g></>}
      {kind === 'palace' && <><rect y="158" width="320" height="42" fill="#c98b5e" /><g fill="#f7e3cc"><path d="M60 96h200v66H60z" /><path d="M44 82h34v80H44zM242 82h34v80h-34z" /></g><g fill="#c6523f"><path d="M44 82q17-34 34 0zM242 82q17-34 34 0zM124 96q36-64 72 0z" /></g><g fill="#7d3b33"><path d="M144 162v-32q16-24 32 0v32zM88 146v-18q9-14 18 0v18zM214 146v-18q9-14 18 0v18z" /></g></>}
      {kind === 'city' && <><g fill="#3d6b86"><path d="M0 104h44v96H0zM128 88h42v112h-42zM262 98h58v102h-58z" /></g><g fill="#12384f"><path d="M34 76h52v124H34zM162 58h50v142h-50zM224 112h52v88h-52zM92 122h44v78H92z" /></g><g fill="#ffd877">{[44, 60, 172, 190, 234, 252, 102, 118].flatMap((x, i) => [128, 148, 168].filter((_, j) => (i + j + n) % 3).map((y) => <path key={`${x}-${y}`} d={`M${x} ${y}h8v9h-8z`} />))}</g></>}
    </svg>
  );
}
