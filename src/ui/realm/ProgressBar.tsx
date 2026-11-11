/**
 * How far along a job is: a bar that fills as it goes, with the job's name
 * and its percentage written on it — the same reading the map gives.
 */
export function ProgressBar({
  label,
  ticksRemaining,
  totalTicks,
  tone = 'gold',
  title,
}: {
  label: string;
  ticksRemaining: number;
  totalTicks: number;
  tone?: 'gold' | 'red' | 'blue' | 'green' | 'purple';
  title?: string;
}) {
  const done = Math.min(1, Math.max(0, 1 - ticksRemaining / Math.max(1, totalTicks)));
  const percent = Math.floor(done * 100);

  return (
    <div
      className={`progress-bar progress-bar--${tone}`}
      title={title}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <span className="progress-bar__fill" style={{ width: `${done * 100}%` }} />
      <span className="progress-bar__label">
        {label} · {percent}%
      </span>
    </div>
  );
}
