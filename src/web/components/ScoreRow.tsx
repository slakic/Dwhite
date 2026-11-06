/** 1–5 picker for urgency or importance; scores at or above the threshold are shown as "high". */
export function ScoreRow(props: {
  label: string;
  value: number;
  threshold: number;
  disabled?: boolean;
  compact?: boolean;
  onChange: (v: number) => void;
}) {
  const size = props.compact ? "w-7 h-7 text-xs" : "w-8 h-8 text-sm";
  return (
    <div className="flex items-center gap-2 mb-1.5" role="group" aria-label={props.label}>
      <span className={`${props.compact ? "w-20 text-xs" : "w-24 text-sm"} text-stone-600`}>{props.label}</span>
      {[1, 2, 3, 4, 5].map((n) => {
        const active = n === props.value;
        const high = n >= props.threshold;
        return (
          <button
            key={n}
            type="button"
            aria-pressed={active}
            disabled={props.disabled}
            className={`${size} rounded border ${
              active
                ? high
                  ? "bg-rose-600 border-rose-600 text-white"
                  : "bg-stone-700 border-stone-700 text-white"
                : "border-stone-300 text-stone-600 hover:bg-stone-100"
            } disabled:opacity-60`}
            onClick={() => !active && props.onChange(n)}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}
