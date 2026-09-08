import React from 'react';

interface SeoScoreBadgeProps {
  score: number;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
}

export const SeoScoreBadge: React.FC<SeoScoreBadgeProps> = ({ score, size = 'md', showLabel = true }) => {
  let colorClass = 'text-emerald-700 bg-emerald-50 border-emerald-200';
  let dotClass = 'bg-emerald-500';
  let label = 'Excellent';

  if (score < 50) {
    colorClass = 'text-rose-700 bg-rose-50 border-rose-200';
    dotClass = 'bg-rose-500';
    label = 'Needs Work';
  } else if (score < 80) {
    colorClass = 'text-amber-700 bg-amber-50 border-amber-200';
    dotClass = 'bg-amber-500';
    label = 'Good';
  }

  const sizeClasses = {
    sm: 'text-xs px-2 py-0.5 gap-1',
    md: 'text-xs px-2.5 py-1 gap-1.5 font-medium',
    lg: 'text-sm px-3.5 py-1.5 gap-2 font-semibold'
  }[size];

  return (
    <span className={`inline-flex items-center rounded-full border ${colorClass} ${sizeClasses}`}>
      <span className={`w-2 h-2 rounded-full ${dotClass} animate-pulse`} />
      <span>{score}%</span>
      {showLabel && <span className="opacity-75 font-normal">({label})</span>}
    </span>
  );
};
