"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth, setToken } from "@/lib/auth";
import { resolveReturnTo } from "@/lib/returnTo";
import {
  buildGoogleSignInUrl,
  redeemGoogleSignInCode,
  SIGN_IN_FAILED_MESSAGE,
} from "@/lib/googleSignIn";
import { useSignInOptions } from "@/lib/useSignInOptions";
import {
  rememberPostLoginRedirect,
  takePostLoginRedirect,
} from "@/lib/postLoginRedirect";

const loginSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export type LoginFormData = z.infer<typeof loginSchema>;

export function useLogin() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, login } = useAuth();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // null until the server says what it offers
  const signInOptions = useSignInOptions();
  const isGoogleAvailable = signInOptions ? signInOptions.google : null;
  // Set once the Google sign-in branch has started a full-page navigation
  const isNavigating = useRef(false);
  // A sign-in code can be traded in once; effects may run twice in development
  const redeemedCode = useRef<string | null>(null);

  const form = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
  });

  // Only a /share/<id> path is honoured; anything else (other sites, other
  // app paths) falls back to the home page. "?next=" is the same thing.
  const returnTo = resolveReturnTo(
    searchParams?.get("returnTo") ?? searchParams?.get("next"),
  );

  useEffect(() => {
    // "?next=/share/…" — return there after sign-in (also survives Google OAuth)
    rememberPostLoginRedirect(searchParams?.get("next"));

    // Back from Google with a one-time code: trade it for the session
    const code = searchParams?.get("code");
    if (code && redeemedCode.current !== code) {
      redeemedCode.current = code;
      isNavigating.current = true;
      redeemGoogleSignInCode(code)
        .then((token) => {
          setToken(token);
          window.location.href =
            returnTo !== "/" ? returnTo : takePostLoginRedirect();
        })
        .catch((error: unknown) => {
          isNavigating.current = false;
          setErrorMessage(
            error instanceof Error ? error.message : SIGN_IN_FAILED_MESSAGE,
          );
        });
    }
    // Already decoded by searchParams
    const googleError = searchParams?.get("error");
    if (googleError) setErrorMessage(googleError);
  }, [searchParams, returnTo]);

  // The single place that navigates after sign-in (and when already signed
  // in): signing in sets `user`, which lands here — so the remembered path is
  // used exactly once
  useEffect(() => {
    if (user && !isNavigating.current) {
      const remembered = takePostLoginRedirect();
      router.replace(returnTo !== "/" ? returnTo : remembered);
    }
  }, [user, router, returnTo]);

  const redirectToGoogleSignIn = async () => {
    setErrorMessage(null);
    try {
      // Keeps a safe share-page returnTo across a retry from /login
      window.location.href = await buildGoogleSignInUrl(returnTo);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : SIGN_IN_FAILED_MESSAGE,
      );
    }
  };

  const submitLogin = form.handleSubmit(async (data) => {
    setErrorMessage(null);
    try {
      await login(data.email, data.password);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Invalid email or password",
      );
    }
  });

  return {
    form,
    errorMessage,
    submitLogin,
    redirectToGoogleSignIn,
    isGoogleAvailable,
    // Shown only where the server lets people create their own account; it
    // keeps a share-page returnTo, so signing up also comes back there
    signUpHref:
      signInOptions?.signUp === true
        ? returnTo !== "/"
          ? `/signup?returnTo=${encodeURIComponent(returnTo)}`
          : "/signup"
        : null,
    isSubmitting: form.formState.isSubmitting,
  };
}
