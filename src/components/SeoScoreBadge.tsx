import React from 'react';

interface SeoScoreBadgeProps {
    score: number;
    size?: 'sm' | 'md' | 'lg';
    showLabel?: boolean;
}

export const SeoScoreBadge: React.FC<SeoScoreBadgeProps> = ({ score, size = 'md', showLabel = true }) => {
    let tone = 'border-ink text-ink';
    let label = 'Excellent';

    if (score < 50) {
        tone = 'border-accent text-accent';
        label = 'Needs Work';
    } else if (score < 80) {
        tone = 'border-rule text-ink-soft';
        label = 'Good';
    }

    const sizeClasses = {
        sm: 'text-[9px] px-1.5 py-0.5 gap-1',
        md: 'text-[10px] px-2 py-0.5 gap-1.5',
        lg: 'text-[11px] px-2.5 py-1 gap-2'
    }[size];

    return (
        <span
            className={`inline-flex items-center border bg-paper font-mono uppercase tracking-[0.12em] whitespace-nowrap ${tone} ${sizeClasses}`}
        >
            <span>{score}</span>
            {showLabel && <span className="opacity-60 normal-case tracking-normal">/ {label}</span>}
        </span>
    );
};
