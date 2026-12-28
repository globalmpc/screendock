"use client";

import { useState } from "react";
import { toast } from "sonner";
import { authApi } from "@/lib/api";
import { setToken } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

// Ends every other browser and desktop sign-in, for example after a lost laptop
export function SessionsCard() {
  const [working, setWorking] = useState(false);

  const signOutOthers = async () => {
    setWorking(true);
    try {
      const response = await authApi.signOutOtherDevices();
      setToken(response.data.token);
      toast.success("Signed out of all other devices");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not sign out other devices");
    } finally {
      setWorking(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sessions</CardTitle>
        <CardDescription>
          Signed in somewhere you no longer use? End every session except this one.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={signOutOthers} disabled={working}>
          {working ? "Signing out..." : "Sign out of other devices"}
        </Button>
      </CardContent>
    </Card>
  );
}
