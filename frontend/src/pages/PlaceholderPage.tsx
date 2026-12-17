export function PlaceholderPage({ title, description }: { title: string; description: string }) {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
      <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center">
        <p className="text-sm text-gray-600">{description}</p>
        <p className="mt-1 text-xs text-gray-400">Coming in a later step.</p>
      </div>
    </section>
  );
}
