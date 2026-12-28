"use client";

import { useEffect, useState } from "react";
import { fetchSignInOptions, type SignInOptions } from "@/lib/googleSignIn";

/** What this server offers on its sign-in page: null until it answers. */
export function useSignInOptions(): SignInOptions | null {
  const [options, setOptions] = useState<SignInOptions | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSignInOptions().then((answer) => {
      if (!cancelled) setOptions(answer);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return options;
}

/**
 * Whether this server offers Google sign-in: null until the server answers,
 * then true or false.
 */
export function useGoogleSignInAvailable(): boolean | null {
  const options = useSignInOptions();
  return options ? options.google : null;
}
