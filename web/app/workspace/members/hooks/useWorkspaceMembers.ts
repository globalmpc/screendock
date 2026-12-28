"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { workspacesApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface InviteFormState {
  name: string;
  email: string;
  role: string;
}

export interface InvitedMember {
  name: string;
  email: string;
  tempPassword: string;
}

const initialInviteForm: InviteFormState = {
  name: "",
  email: "",
  role: "MEMBER",
};

export function useWorkspaceMembers() {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const [showInvite, setShowInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState<InviteFormState>(initialInviteForm);
  // The one-time password lives only in this state until the modal closes
  const [invited, setInvited] = useState<InvitedMember | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["workspace-members"],
    queryFn: () => workspacesApi.getMembers(),
  });

  const inviteMutation = useMutation({
    mutationFn: (payload: { email: string; name: string; role: string }) =>
      workspacesApi.inviteMember(payload),
    onSuccess: (response) => {
      try {
        queryClient.invalidateQueries({ queryKey: ["workspace-members"] });
        setInviteForm(initialInviteForm);
        const { tempPassword, name, email } = response.data;
        if (tempPassword) {
          // Keep the modal open on the password screen
          setInvited({ name, email, tempPassword });
          return;
        }
        toast.success(response.data.message);
        setShowInvite(false);
      } catch {
        toast.error("Failed to invite member");
      }
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to invite member");
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: string }) =>
      workspacesApi.changeRole(memberId, role),
    onSuccess: (response) => {
      try {
        toast.success(`Role updated to ${response.data.role}`);
        queryClient.invalidateQueries({ queryKey: ["workspace-members"] });
      } catch {
        toast.error("Failed to update role");
      }
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to update role");
    },
  });

  const members = data?.data || [];
  const isAdmin = currentUser?.role === "ADMIN";

  const openInvite = () => setShowInvite(true);
  const closeInvite = () => {
    setShowInvite(false);
    setInvited(null);
  };
  const updateInviteForm = (patch: Partial<InviteFormState>) =>
    setInviteForm((f) => ({ ...f, ...patch }));
  const submitInvite = () => inviteMutation.mutate(inviteForm);
  const changeRole = (memberId: string, role: string) =>
    roleMutation.mutate({ memberId, role });

  return {
    currentUser,
    members,
    isLoading,
    isAdmin,
    showInvite,
    inviteForm,
    invited,
    openInvite,
    closeInvite,
    updateInviteForm,
    submitInvite,
    isInviting: inviteMutation.isPending,
    changeRole,
  };
}
