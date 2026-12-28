import { useState } from "react";
import { Check, Copy, KeyRound, Mail, X } from "lucide-react";
import type { InvitedMember } from "../hooks/useWorkspaceMembers";
import { useGoogleSignInAvailable } from "@/lib/useSignInOptions";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface InviteFormValues {
  name: string;
  email: string;
  role: string;
}

interface InviteMemberModalProps {
  form: InviteFormValues;
  invited: InvitedMember | null;
  isInviting: boolean;
  onChange: (patch: Partial<InviteFormValues>) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export function InviteMemberModal({
  form,
  invited,
  isInviting,
  onChange,
  onClose,
  onSubmit,
}: InviteMemberModalProps) {
  // Google is only mentioned on a server that offers Google sign-in
  const hasGoogleSignIn = useGoogleSignInAvailable() !== false;

  if (invited) {
    return (
      <InvitedPasswordView
        invited={invited}
        hasGoogleSignIn={hasGoogleSignIn}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl animate-scale-in">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold">Invite Team Member</h2>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Full Name</label>
            <input
              placeholder="John Doe"
              value={form.name}
              onChange={(e) => onChange({ name: e.target.value })}
              className="w-full h-10 rounded-xl border border-gray-200 bg-white px-4 text-sm placeholder:text-muted-foreground focus:border-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium">Email Address</label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="email"
                placeholder="john@example.com"
                value={form.email}
                onChange={(e) => onChange({ email: e.target.value })}
                className="w-full h-10 rounded-xl border border-gray-200 bg-white pl-10 pr-4 text-sm placeholder:text-muted-foreground focus:border-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium">Role</label>
            <Select
              value={form.role}
              onValueChange={(v) => onChange({ role: v })}
            >
              <SelectTrigger className="rounded-xl border-gray-200 h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="ADMIN">Admin</SelectItem>
                <SelectItem value="MEMBER">Member</SelectItem>
                <SelectItem value="VIEWER">Viewer</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <p className="text-xs text-muted-foreground">
            We create a one-time password for them.
            {hasGoogleSignIn && " They can also sign in with Google."}
          </p>

          <div className="flex gap-3 pt-2">
            <button
              onClick={onClose}
              className="flex-1 h-10 rounded-xl border border-gray-200 text-sm font-medium hover:bg-gray-50 transition-all"
            >
              Cancel
            </button>
            <button
              onClick={onSubmit}
              disabled={!form.name.trim() || !form.email.trim() || isInviting}
              className="flex-1 h-10 rounded-xl bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              {isInviting ? "Inviting..." : "Send Invite"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Shown once, right after the invite: the password is not stored anywhere
// in the app and cannot be shown again
function InvitedPasswordView({
  invited,
  hasGoogleSignIn,
  onClose,
}: {
  invited: InvitedMember;
  hasGoogleSignIn: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invited.tempPassword);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the password is still on screen to copy by hand
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl animate-scale-in">
        <div className="flex items-center gap-3 mb-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50">
            <KeyRound className="h-5 w-5 text-violet-600" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">{invited.name} is invited</h2>
            <p className="text-sm text-muted-foreground">{invited.email}</p>
          </div>
        </div>

        <p className="text-sm text-gray-700 mb-3">
          Send them this one-time password. They choose their own password the
          first time they sign in
          {hasGoogleSignIn ? ", or they can sign in with Google instead." : "."}
        </p>

        <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 p-3">
          <code className="flex-1 select-all break-all font-mono text-sm">
            {invited.tempPassword}
          </code>
          <button
            onClick={copy}
            className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium hover:bg-white transition-colors"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>

        <p className="mt-3 text-xs text-amber-700">
          This password is shown only once. Close this window and it is gone.
        </p>

        <button
          onClick={onClose}
          className="mt-5 w-full h-10 rounded-xl bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 transition-all"
        >
          Done
        </button>
      </div>
    </div>
  );
}
