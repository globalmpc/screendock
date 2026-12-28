"use client";

import Link from "next/link";
import { Video } from "lucide-react";
import { useLogin } from "../hooks/useLogin";
import { GoogleSignInButton } from "./GoogleSignInButton";

export function LoginForm() {
  const {
    form,
    errorMessage,
    submitLogin,
    redirectToGoogleSignIn,
    isGoogleAvailable,
    signUpHref,
    isSubmitting,
  } = useLogin();
  const {
    register,
    formState: { errors },
  } = form;

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12 bg-[#FAFAFA]">
      <div className="w-full max-w-[420px] space-y-8">
        <div className="flex flex-col items-center lg:items-start">
          <div className="flex items-center gap-2.5 mb-8 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-600">
              <Video className="h-5 w-5 text-white" />
            </div>
            <span className="text-xl font-bold tracking-tight">ScreenDock</span>
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-center lg:text-left">
            Welcome back
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground text-center lg:text-left">
            Sign in to your ScreenDock account
          </p>
        </div>

        <form onSubmit={submitLogin} className="space-y-5">
          {errorMessage && (
            <div className="rounded-xl bg-red-50 border border-red-100 p-3.5 text-sm text-red-600">
              {errorMessage}
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="email"
              className="block text-sm font-medium text-foreground"
            >
              Email
            </label>
            <input
              id="email"
              type="email"
              placeholder="you@example.com"
              className="w-full h-11 rounded-xl border border-gray-200 bg-white px-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all duration-200"
              {...register("email")}
            />
            {errors.email && (
              <p className="text-xs text-red-600 mt-1">{errors.email.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="password"
              className="block text-sm font-medium text-foreground"
            >
              Password
            </label>
            <input
              id="password"
              type="password"
              placeholder="Enter your password"
              className="w-full h-11 rounded-xl border border-gray-200 bg-white px-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all duration-200"
              {...register("password")}
            />
            {errors.password && (
              <p className="text-xs text-red-600 mt-1">
                {errors.password.message}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full h-11 rounded-xl bg-violet-600 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200"
          >
            {isSubmitting ? (
              <span className="flex items-center justify-center gap-2">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                Signing in...
              </span>
            ) : (
              "Sign in"
            )}
          </button>
        </form>

        {signUpHref && (
          <p className="text-sm text-muted-foreground text-center">
            New here?{" "}
            <Link
              href={signUpHref}
              className="font-medium text-violet-600 hover:text-violet-700"
            >
              Create an account
            </Link>
          </p>
        )}

        {/* Not shown on a server without Google sign-in. Until the server
            answers, the space is kept (hidden) so the form does not jump. */}
        {isGoogleAvailable !== false && (
          <div
            className={
              isGoogleAvailable === null ? "invisible space-y-8" : "space-y-8"
            }
            aria-hidden={isGoogleAvailable === null}
          >
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-gray-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-[#FAFAFA] px-3 text-muted-foreground">
                  or continue with
                </span>
              </div>
            </div>

            <GoogleSignInButton
              onClick={redirectToGoogleSignIn}
              disabled={isGoogleAvailable === null}
            />
          </div>
        )}
      </div>
    </div>
  );
}
