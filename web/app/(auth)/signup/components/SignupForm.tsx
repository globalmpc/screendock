"use client";

import Link from "next/link";
import { Video } from "lucide-react";
import { MIN_PASSWORD_LENGTH, useSignup } from "../hooks/useSignup";

const inputClass =
  "w-full h-11 rounded-xl border border-gray-200 bg-white px-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all duration-200";
const labelClass = "block text-sm font-medium text-foreground";
const errorClass = "text-xs text-red-600 mt-1";

export function SignupForm() {
  const { form, errorMessage, submitSignup, isSubmitting, canSignUp, signInHref } =
    useSignup();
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
            Create your account
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground text-center lg:text-left">
            Start recording and sharing videos
          </p>
        </div>

        {canSignUp === null && (
          <div className="flex justify-center py-8" aria-label="Loading">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-violet-200 border-t-violet-600" />
          </div>
        )}

        {canSignUp === false && (
          <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-foreground">
            <p className="font-medium">Sign-up is off on this server</p>
            <p className="mt-1 text-muted-foreground">
              Sign in with your company Google account, or ask your admin for
              an invite.
            </p>
          </div>
        )}

        {canSignUp === true && (
          <form onSubmit={submitSignup} className="space-y-5" noValidate>
            {errorMessage && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-100 p-3.5 text-sm text-red-600"
              >
                {errorMessage}
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="name" className={labelClass}>
                Name
              </label>
              <input
                id="name"
                type="text"
                autoComplete="name"
                placeholder="Your name"
                className={inputClass}
                {...register("name")}
              />
              {errors.name && <p className={errorClass}>{errors.name.message}</p>}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="email" className={labelClass}>
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                className={inputClass}
                {...register("email")}
              />
              {errors.email && <p className={errorClass}>{errors.email.message}</p>}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="password" className={labelClass}>
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete="new-password"
                placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                className={inputClass}
                {...register("password")}
              />
              {errors.password && (
                <p className={errorClass}>{errors.password.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="confirmPassword" className={labelClass}>
                Confirm password
              </label>
              <input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                placeholder="Type the password again"
                className={inputClass}
                {...register("confirmPassword")}
              />
              {errors.confirmPassword && (
                <p className={errorClass}>{errors.confirmPassword.message}</p>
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
                  Creating account...
                </span>
              ) : (
                "Create account"
              )}
            </button>
          </form>
        )}

        {canSignUp !== null && (
          <p className="text-sm text-muted-foreground text-center">
            Already have an account?{" "}
            <Link
              href={signInHref}
              className="font-medium text-violet-600 hover:text-violet-700"
            >
              Sign in
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}
