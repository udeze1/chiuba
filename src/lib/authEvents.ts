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

// The server refused a money request because the account PIN has not been proven in this session (or has not been set up on the server yet). The navigation root reacts by
// opening the PIN screen instead of leaving the customer on a failed payment.
const pinRequiredListeners = new Set<Listener>();

export function onPinRequired(listener: Listener): () => void {
  pinRequiredListeners.add(listener);
  return () => {
    pinRequiredListeners.delete(listener);
  };
}

export function emitPinRequired(): void {
  pinRequiredListeners.forEach((listener) => listener());
}
