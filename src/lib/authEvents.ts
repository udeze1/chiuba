// A tiny, platform-free bridge between the API layer and navigation: apiClient
// (which has no access to React or navigation) announces that the stored
// session is no longer valid, and the navigation root reacts by sending the
// user back to sign-in. Fired only after the session has been cleared locally.
type Listener = () => void;

const sessionEndedListeners = new Set<Listener>();

export function onSessionEnded(listener: Listener): () => void {
  sessionEndedListeners.add(listener);
  return () => {
    sessionEndedListeners.delete(listener);
  };
}

export function emitSessionEnded(): void {
  sessionEndedListeners.forEach((listener) => listener());
}
