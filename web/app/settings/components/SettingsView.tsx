"use client";

import { useSettings } from "../hooks/useSettings";
import { SettingsHeader } from "./SettingsHeader";
import { ProfileCard } from "./ProfileCard";
import { PasswordCard } from "./PasswordCard";
import { SessionsCard } from "./SessionsCard";
import { NotificationsCard } from "./NotificationsCard";
import { StorageCard } from "./StorageCard";
import { RecordingDefaultsCard } from "./RecordingDefaultsCard";
import { SharingCard } from "./SharingCard";

export function SettingsView() {
  const {
    user,
    name,
    setName,
    emailNotifications,
    setEmailNotifications,
    commentNotifications,
    setCommentNotifications,
    viewNotifications,
    setViewNotifications,
    defaultRecordingMode,
    setDefaultRecordingMode,
    defaultCameraEnabled,
    setDefaultCameraEnabled,
    avatarPreview,
    savingProfile,
    defaultVisibility,
    savingVisibility,
    handleDefaultVisibilityChange,
    storagePreference,
    s3Configured,
    googleConfigured,
    initials,
    fileInputRef,
    handleAvatarChange,
    handleSaveProfile,
    handleSaveNotifications,
    handleSaveRecording,
    handleStoragePreferenceChange,
    triggerAvatarSelect,
  } = useSettings();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <SettingsHeader />

      <ProfileCard
        user={user}
        name={name}
        onNameChange={setName}
        avatarPreview={avatarPreview}
        initials={initials}
        savingProfile={savingProfile}
        fileInputRef={fileInputRef}
        onAvatarChange={handleAvatarChange}
        onSelectAvatar={triggerAvatarSelect}
        onSaveProfile={handleSaveProfile}
        avatarUploadAvailable={s3Configured}
      />

      {user?.hasPassword && <PasswordCard />}

      <SharingCard
        defaultVisibility={defaultVisibility}
        saving={savingVisibility}
        onDefaultVisibilityChange={handleDefaultVisibilityChange}
      />

      <SessionsCard />

      <NotificationsCard
        emailNotifications={emailNotifications}
        onEmailNotificationsChange={setEmailNotifications}
        commentNotifications={commentNotifications}
        onCommentNotificationsChange={setCommentNotifications}
        viewNotifications={viewNotifications}
        onViewNotificationsChange={setViewNotifications}
        onSaveNotifications={handleSaveNotifications}
      />

      <StorageCard
        s3Configured={s3Configured}
        googleConfigured={googleConfigured}
        storagePreference={storagePreference}
        onStoragePreferenceChange={handleStoragePreferenceChange}
      />

      <RecordingDefaultsCard
        defaultRecordingMode={defaultRecordingMode}
        onDefaultRecordingModeChange={setDefaultRecordingMode}
        defaultCameraEnabled={defaultCameraEnabled}
        onDefaultCameraEnabledChange={setDefaultCameraEnabled}
        onSaveRecording={handleSaveRecording}
      />
    </div>
  );
}
