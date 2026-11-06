import { useQuery } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { api } from "../api";
import { keys } from "../queries";
import { dateTimeLabel } from "../format";

function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** End-of-day summaries saved by Claude, newest first. */
export function ReviewsView() {
  const reviews = useQuery({ queryKey: keys.reviews, queryFn: api.reviews });
  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto p-6 space-y-4">
        <h2 className="text-lg font-semibold">Daily reviews</h2>
        {reviews.isError && <p className="text-sm text-red-700">{reviews.error.message}</p>}
        {reviews.data?.length === 0 && (
          <p className="text-sm text-stone-500">
            No reviews yet. At the end of the day, use <strong>End of day</strong> on the board (or “Dwhite: end of day” in Claude
            Desktop): Claude summarizes the day, saves it here and proposes tomorrow's focus.
          </p>
        )}
        {reviews.data?.map((r) => (
          <article key={r.date} aria-label={`Review ${r.date}`} className="rounded border border-stone-200 bg-white p-4">
            <header className="mb-2 flex items-baseline gap-2">
              <h3 className="font-semibold">{dayLabel(r.date)}</h3>
              <span className="ml-auto text-xs text-stone-500">saved {dateTimeLabel(r.updatedAt)}</span>
            </header>
            <div className="markdown text-sm">
              <Markdown components={{ a: (props) => <a {...props} target="_blank" rel="noopener noreferrer" /> }}>
                {r.summaryMarkdown}
              </Markdown>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
