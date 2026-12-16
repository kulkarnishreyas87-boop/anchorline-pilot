import { FAMILIES, loadView } from "@/lib/view";
import { ValueChart } from "../chart";
import { Down, Nav, Status, change, pct, result, tone, usd } from "../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Family view | Anchorline pilot" };

export default async function Family() {
  const v = await loadView();
  if (!v) return <Down on="family" />;
  const share = (n: number) => n / FAMILIES, g = v.start ? (v.gain / v.start) * 100 : 0;
  return (
    <><Nav on="family" /><main>
      <p className="soft">For a family&apos;s point of contact</p>
      <h1>{v.snap ? <>Your family&apos;s share is worth {usd(share(v.snap.equity))}</> : "The pilot has not started yet"}</h1>
      <Status v={v} />
      {v.snap && v.start && <dl className="facts">
        <div><dt>Share at the start</dt><dd>{usd(share(v.start))}</dd></div>
        <div><dt>Change since the start</dt><dd className={tone(v.gain)}>{change(share(v.gain))} ({pct(g)})</dd></div>
        <div><dt>Kept in cash</dt><dd>{usd(share(v.snap.cash))}</dd></div>
      </dl>}
      {v.start && <ValueChart label="Your family's share" start={share(v.start)} points={v.curve.map((p) => ({ at: p.at, value: share(p.equity) }))} />}
      <h2>What your share is invested in</h2>
      {!v.snap?.positions.length ? <p className="soft">Everything is in cash at the moment.</p> : <div className="scroll"><table>
        <thead><tr><th>Stock</th><th className="n">Your share</th><th className="n">Since bought</th></tr></thead>
        <tbody>{v.snap.positions.map((p) => { const t = v.held.find((x) => x.symbol === p.symbol), r = t && result(t, v); return <tr key={p.symbol}><td><strong>{p.symbol}</strong>{t && <><br /><span className="soft">{t.headline}</span></>}</td><td className="n">{usd(share(p.marketValue))}</td><td className={`n ${r ? tone(r.usd) ?? "" : ""}`}>{r ? pct(r.pct) : ""}</td></tr>; })}</tbody>
      </table></div>}
      <h2>About this page</h2>
      <p>The pilot is one portfolio shared by {FAMILIES} families. This page shows an equal share, one fourteenth. It is a trial with paper money, so these are not real gains or losses. For questions, please speak to Karthik.</p>
    </main></>
  );
}
