import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { detectOptimalNetworkRoute } from '../lib/lan-detector.js';
import { useUiStore } from '../lib/ui-store.js';

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  const { theme, setActiveRoute } = useUiStore();

  useEffect(() => {
    document.documentElement.setAttribute('data-nm-theme', theme);
  }, [theme]);

  useEffect(() => {
    detectOptimalNetworkRoute().then(({ route, latencyMs }) => {
      if (route === 'lan') {
        setActiveRoute(route, latencyMs);
      }
    });
  }, [setActiveRoute]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
