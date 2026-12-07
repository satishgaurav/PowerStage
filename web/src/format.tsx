import { Fragment, type ReactNode } from "react";

/** Render the engine's markup: ``V_{OUT}`` is a subscript, ``x^{2}`` a superscript. */
export function Tx({ s }: { s: string }) {
  const parts: ReactNode[] = [];
  const re = /([_^])\{([^}]*)\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) parts.push(<Fragment key={i++}>{s.slice(last, m.index)}</Fragment>);
    parts.push(m[1] === "_" ? <sub key={i++}>{m[2]}</sub> : <sup key={i++}>{m[2]}</sup>);
    last = re.lastIndex;
  }
  if (last < s.length) parts.push(<Fragment key={i++}>{s.slice(last)}</Fragment>);
  return <>{parts}</>;
}
