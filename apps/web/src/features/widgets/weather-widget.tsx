import { useQuery } from '@tanstack/react-query';
import { CloudSun } from 'lucide-react';
import { apiRequest } from '../../lib/api-client.js';

export function WeatherWidget({ city }: { city?: string }) {
  const weatherQuery = useQuery({
    queryKey: ['widget-weather', city ?? 'default'],
    queryFn: () =>
      apiRequest<{ city: string; temperatureC: number; summary: string }>(
        `/api/v1/ops/weather${city ? `?city=${encodeURIComponent(city)}` : ''}`,
      ),
    staleTime: 25 * 60_000,
    retry: false,
  });

  if (weatherQuery.isError || !weatherQuery.data) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-[var(--nm-text-3)]">
        <CloudSun className="h-3.5 w-3.5 stroke-[1.5]" />
        <span>天气待同步</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-[var(--nm-text-2)]">
      <CloudSun className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-text-3)]" />
      <span className="font-medium text-[var(--nm-text)] font-mono-num">
        {weatherQuery.data.temperatureC}°C
      </span>
      <span>
        {weatherQuery.data.city} · {weatherQuery.data.summary}
      </span>
    </span>
  );
}
