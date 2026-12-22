import { PageLayout } from "@/layouts";
import { openUrl } from "@tauri-apps/plugin-opener";
import logo from "@/assets/mirage.svg";

const projects = [
  ["Freely", "lambdaflows/freely"],
  ["Pluely", "iamsrikanthnani/pluely"],
  ["Agor", "AgorLive"],
];

export default function Dashboard() {
  return (
    <PageLayout title="About Mirage" description="Local CLI assistant · GPL-3.0">
      <section className="max-w-xl space-y-4 rounded-xl border p-6 text-sm">
        <img src={logo} alt="" className="size-20" />
        <h2 className="text-xl font-semibold">Mirage</h2>
        <p>Choose an agent in Dev space. Sign in through its CLI, then use Test CLI to check your setup.</p>
        <h3 className="font-semibold">Lineage &amp; acknowledgments</h3>
        <p>Mirage is a modified fork of Freely (GPL-3.0), based on Pluely by Srikanth Nani (GPL-3.0). Agor inspired the CLI integration.</p>
        <div className="flex gap-4">
          {projects.map(([name, path]) => (
            <button key={name} className="underline" onClick={() => openUrl("https://github.com/" + path)}>{name}</button>
          ))}
        </div>
      </section>
    </PageLayout>
  );
}
