export function PlaceholderPage({ title, description }: { title: string; description: string }) {
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
        <p className="text-sm text-slate-600">{description}</p>
        <p className="mt-1 text-xs text-slate-400">Coming in a later step.</p>
      </div>
    </section>
  );
}
