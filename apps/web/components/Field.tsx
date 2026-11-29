type Props = { label: string; name: string; type?: string; error?: string; defaultValue?: string | number };

export default function Field({ label, name, type = "text", error, defaultValue }: Props) {
  return (
    <div>
      <label htmlFor={name} className="text-sm font-medium">{label}</label>
      <input id={name} name={name} type={type} defaultValue={defaultValue} aria-invalid={!!error} aria-describedby={error ? `${name}-err` : undefined} className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
      {error && <span id={`${name}-err`} role="alert" className="text-sm text-red-700">{error}</span>}
    </div>
  );
}
