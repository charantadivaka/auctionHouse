"use client";

import { Clock, Zap } from 'lucide-react';
import { useSharedNow } from '@/lib/clock';

export default function CountdownTimer({
  endTime,
  className = '',
  iconClassName = '',
}: {
  endTime: string | Date;
  className?: string;
  iconClassName?: string;
}) {
  const now = useSharedNow();

  if (!endTime || now === 0) {
    return (
      <span className={`flex items-center gap-1 opacity-50 ${className}`}>
        <Clock className={`w-3 h-3 ${iconClassName}`} aria-hidden="true" /> ...
      </span>
    );
  }

  const endDate = new Date(endTime);
  const endMs = endDate.getTime();
  if (isNaN(endMs)) {
    return null;
  }

  const distance = endMs - now;

  if (distance < 0) {
    return (
      <span className={`flex items-center gap-1 font-bold text-gray-500 ${className}`}>
        Closed
      </span>
    );
  }

  const days = Math.floor(distance / (1000 * 60 * 60 * 24));
  const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((distance % (1000 * 60)) / 1000);

  const format = (num: number) => num.toString().padStart(2, '0');
  const isEndingSoon = days === 0 && hours === 0 && minutes < 60;
  const isoString = endDate.toISOString();

  if (days > 0) {
    return (
      <time
        dateTime={isoString}
        aria-label={`${days} days ${hours} hours remaining`}
        className={`flex items-center gap-1 font-semibold text-gray-700 ${className}`}
      >
        <Clock className={`w-3 h-3 text-indigo-500 ${iconClassName}`} aria-hidden="true" />
        {days}d {format(hours)}h
      </time>
    );
  }

  return (
    <time
      dateTime={isoString}
      aria-label={`${hours} hours ${minutes} minutes ${seconds} seconds remaining`}
      className={`flex items-center gap-1 tabular-nums font-semibold ${isEndingSoon ? 'text-red-600 animate-pulse' : 'text-gray-700'} ${className}`}
    >
      {isEndingSoon ? (
        <Zap className={`w-3 h-3 text-red-500 ${iconClassName}`} aria-hidden="true" />
      ) : (
        <Clock className={`w-3 h-3 text-indigo-500 ${iconClassName}`} aria-hidden="true" />
      )}
      {format(hours)}:{format(minutes)}:{format(seconds)}
    </time>
  );
}
