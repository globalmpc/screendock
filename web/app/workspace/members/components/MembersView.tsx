"use client";

import { useWorkspaceMembers } from "../hooks/useWorkspaceMembers";
import { MembersHeader } from "./MembersHeader";
import { InviteMemberModal } from "./InviteMemberModal";
import { MembersList } from "./MembersList";
import { MembersLoading } from "./MembersLoading";

export function MembersView() {
  const {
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
    isInviting,
    changeRole,
  } = useWorkspaceMembers();

  if (isLoading) {
    return <MembersLoading />;
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <MembersHeader
        memberCount={members.length}
        isAdmin={isAdmin}
        onInvite={openInvite}
      />

      {showInvite && (
        <InviteMemberModal
          form={inviteForm}
          invited={invited}
          isInviting={isInviting}
          onChange={updateInviteForm}
          onClose={closeInvite}
          onSubmit={submitInvite}
        />
      )}

      <MembersList
        members={members}
        currentUser={currentUser}
        canManage={isAdmin}
        onChangeRole={changeRole}
      />
    </div>
  );
}
