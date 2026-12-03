import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Local SQLite is fast and the app is the only writer — no need for background refetching.
      staleTime: Infinity,
      retry: false,
    },
  },
});
