import { createContext, type ReactNode, useContext } from "react";
import type { ConfectQueryClient } from "./ConfectQueryClient.js";

const ConfectQueryClientContext = createContext<ConfectQueryClient | null>(
  null,
);

export interface ConfectQueryClientProviderProps {
  readonly client: ConfectQueryClient;
  readonly children: ReactNode;
}

/**
 * Provides a `ConfectQueryClient` to descendants via React context so
 * `useConfectQueryClient()` can resolve it without prop drilling.
 *
 * Render this inside (or above) your `QueryClientProvider`; the two clients
 * are independent and both required.
 */
export const ConfectQueryClientProvider = ({
  client,
  children,
}: ConfectQueryClientProviderProps) => (
  <ConfectQueryClientContext.Provider value={client}>
    {children}
  </ConfectQueryClientContext.Provider>
);

/**
 * Returns the nearest `ConfectQueryClient` from context. Throws if no provider
 * is mounted above the caller.
 */
export const useConfectQueryClient = (): ConfectQueryClient => {
  const client = useContext(ConfectQueryClientContext);
  if (client === null) {
    throw new Error(
      "useConfectQueryClient: no ConfectQueryClientProvider found in the component tree",
    );
  }
  return client;
};
