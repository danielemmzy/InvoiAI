import "./hermes-fonts.css";

export function MaterialIcon({ name, size = 20, className = "" }: { name: string; size?: number; className?: string }) {
  return <span aria-hidden="true" className={`hi-msi hc-msi ${className}`} style={{ fontSize: size }}>{name}</span>;
}
