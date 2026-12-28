"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "@/lib/auth";
import { resolveReturnTo } from "@/lib/returnTo";
import { takePostLoginRedirect } from "@/lib/postLoginRedirect";
import { useSignInOptions } from "@/lib/useSignInOptions";

// The server checks all of this again (and more: see lib/password.ts there)
export const MIN_PASSWORD_LENGTH = 12;

const signupSchema = z
  .object({
    name: z.string().trim().min(1, "Please enter your name").max(100),
    email: z.string().trim().email("Please enter a valid email address"),
    password: z
      .string()
      .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
      .max(128, "Use at most 128 characters"),
    confirmPassword: z.string(),
  })
  // There is no "forgot password" yet, so a typo must be caught here
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "The two passwords do not match",
  });

export type SignupFormData = z.infer<typeof signupSchema>;

export function useSignup() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, register: createAccount } = useAuth();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // null until the server says whether people may sign up here
  const signInOptions = useSignInOptions();

  const form = useForm<SignupFormData>({
    resolver: zodResolver(signupSchema),
  });

  // Only a /share/<id> path is honoured, as on the sign-in page
  const returnTo = resolveReturnTo(searchParams?.get("returnTo"));

  // Creating the account signs the person in, which lands here. Someone who
  // is already signed in is sent on the same way.
  useEffect(() => {
    if (user) router.replace(returnTo !== "/" ? returnTo : takePostLoginRedirect());
  }, [user, router, returnTo]);

  const submitSignup = form.handleSubmit(async (data) => {
    setErrorMessage(null);
    try {
      await createAccount(data.name, data.email, data.password);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "The account could not be created. Please try again.",
      );
    }
  });

  return {
    form,
    errorMessage,
    submitSignup,
    isSubmitting: form.formState.isSubmitting,
    // null = still asking the server
    canSignUp: signInOptions ? signInOptions.signUp : null,
    signInHref:
      returnTo !== "/"
        ? `/login?returnTo=${encodeURIComponent(returnTo)}`
        : "/login",
  };
}
