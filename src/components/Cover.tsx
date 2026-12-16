export default function Cover({ url, title, size = "md" }: { url: string | null; title: string; size?: "sm" | "md" | "lg" }) {
  if (url) return <img className={`cover cover-${size}`} src={url} alt="" loading={size === "sm" ? "lazy" : "eager"} />;
  return (
    <div className={`cover cover-${size} cover-placeholder`} aria-hidden="true">
      <span>{title.slice(0, 40)}</span>
    </div>
  );
}
