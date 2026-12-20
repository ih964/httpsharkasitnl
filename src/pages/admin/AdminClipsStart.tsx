import { ArrowLeft, ArrowUpRight, Laptop, MonitorPlay } from "lucide-react";
import { Link } from "react-router-dom";

export default function AdminClipsStart() {
  const publish = window.location.hash === "#publicatie";
  return (
    <main className="min-h-screen bg-[#f3f7f5] px-5 py-10 text-[#14352f] sm:py-16">
      <div className="mx-auto max-w-xl">
        <Link className="mb-6 inline-flex items-center gap-2 text-sm font-medium hover:underline" to="/admin">
          <ArrowLeft size={16} aria-hidden /> Terug naar Harkas Admin
        </Link>
        <section className="rounded-3xl border border-[#d5e4de] bg-white p-6 shadow-sm sm:p-9">
          <MonitorPlay className="mb-6 text-[#12604a]" size={38} aria-hidden />
          <p className="text-xs font-semibold uppercase tracking-widest text-[#12604a]">Harkas IT · Lokaal beheer</p>
          <h1 className="mb-3 mt-2 text-3xl font-bold tracking-tight">AI Clips</h1>
          <p className="leading-relaxed text-[#405f55]">
            Open het dashboard op de Dell 7200. De Dell 3500 verwerkt je video's en beheert je campagnes en accounts.
          </p>
          <a href={publish ? "http://127.0.0.1:8787/#publicatie" : "http://127.0.0.1:8787/"}
            target="_blank" rel="noopener noreferrer"
            className="my-6 inline-flex items-center gap-2 rounded-xl bg-[#115941] px-5 py-3 font-semibold text-white hover:bg-[#0a4834]">
            {publish ? "Publicatie openen" : "Lokaal dashboard openen"} <ArrowUpRight size={18} aria-hidden />
          </a>
          <div className="flex items-start gap-3 rounded-xl bg-[#f1f7f4] p-4 text-sm leading-relaxed">
            <Laptop className="mt-1 shrink-0" size={18} aria-hidden />
            <p><strong>Eerste keer of opnieuw aanmelden?</strong><br />
              Dubbelklik op <strong>Harkas AI Clips</strong> op het bureaublad van de 7200.
              Dat werkt ook zonder deze website.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
