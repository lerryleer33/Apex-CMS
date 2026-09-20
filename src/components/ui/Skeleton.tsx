import React from 'react';

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
  variant?: 'text' | 'circular' | 'rectangular' | 'rounded';
}

export const Skeleton: React.FC<SkeletonProps> = ({
  className = '',
  variant = 'rounded',
  ...props
}) => {
  const getVariantClass = () => {
    switch (variant) {
      case 'circular':
        return 'rounded-full';
      case 'rectangular':
        return 'rounded-none';
      case 'text':
        return 'rounded-sm h-4';
      case 'rounded':
      default:
        return 'rounded-none';
    }
  };

  return (
    <div
      className={`animate-pulse bg-[#e8e8e2] ${getVariantClass()} ${className}`}
      aria-hidden="true"
      {...props}
    />
  );
};

export const CardSkeleton: React.FC<{ count?: number }> = ({ count = 3 }) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="p-5 border border-[#161616] bg-white space-y-4"
        >
          <div className="flex items-center justify-between">
            <Skeleton className="w-1/3 h-5" />
            <Skeleton variant="circular" className="w-8 h-8" />
          </div>
          <Skeleton className="w-full h-12" />
          <div className="flex items-center gap-2 pt-2 border-t border-[#d9d9d2]">
            <Skeleton className="w-16 h-6" />
            <Skeleton className="w-20 h-6" />
          </div>
        </div>
      ))}
    </div>
  );
};

export const TableSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => {
  return (
    <div className="w-full border border-[#161616] bg-white overflow-hidden">
      <div className="p-4 bg-[#fafaf7] border-b border-[#161616] flex items-center justify-between">
        <Skeleton className="w-48 h-6" />
        <Skeleton className="w-28 h-8" />
      </div>
      <div className="divide-y divide-[#d9d9d2] p-2">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="p-3 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 w-1/3">
              <Skeleton variant="circular" className="w-8 h-8 shrink-0" />
              <div className="space-y-1.5 w-full">
                <Skeleton className="w-3/4 h-4" />
                <Skeleton className="w-1/2 h-3" />
              </div>
            </div>
            <Skeleton className="w-24 h-6" />
            <Skeleton className="w-32 h-4 hidden sm:block" />
            <Skeleton className="w-16 h-8" />
          </div>
        ))}
      </div>
    </div>
  );
};
