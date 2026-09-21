import React, { useEffect, useRef, useState, ReactNode } from 'react';

type RevealDirection = 'up' | 'down' | 'left' | 'right' | 'none';

interface RevealProps {
    children: ReactNode;
    /** Direction the content slides in from. */
    direction?: RevealDirection;
    /** Transition delay in ms — useful for staggered children. */
    delay?: number;
    /** Transition duration in ms. */
    duration?: number;
    /** Extra classes for the wrapper. */
    className?: string;
    /** Once visible, stop observing (default true). */
    once?: boolean;
}

const hiddenTransforms: Record<RevealDirection, string> = {
    up: 'translate-y-10',
    down: '-translate-y-10',
    left: 'translate-x-10',
    right: '-translate-x-10',
    none: ''
};

/**
 * Scroll-reveal wrapper: fades + slides children in when they enter the viewport.
 * Respects the user's prefers-reduced-motion setting.
 */
export const Reveal: React.FC<RevealProps> = ({
    children,
    direction = 'up',
    delay = 0,
    duration = 700,
    className = '',
    once = true
}) => {
    const ref = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        // Skip the animation entirely for reduced-motion users
        if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            setVisible(true);
            return;
        }

        const el = ref.current;
        if (!el) return;

        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        setVisible(true);
                        if (once) observer.unobserve(entry.target);
                    } else if (!once) {
                        setVisible(false);
                    }
                });
            },
            { threshold: 0.15, rootMargin: '0px 0px -40px 0px' }
        );

        observer.observe(el);
        return () => observer.disconnect();
    }, [once]);

    return (
        <div
            ref={ref}
            className={`transition-all ease-out will-change-transform ${visible ? 'opacity-100 translate-x-0 translate-y-0' : `opacity-0 ${hiddenTransforms[direction]}`
                } ${className}`}
            style={{ transitionDelay: `${delay}ms`, transitionDuration: `${duration}ms` }}
        >
            {children}
        </div>
    );
};
