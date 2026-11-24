import React, { useEffect, useState } from "react";
import UserPanelGate from "@/components/UserPanelGate";
import { PanelLoadingState } from "@/components/referrals/ReferralUi";
import { UserReferralProgramPage } from "@/pages/user/referrals/UserReferralProgramPage";
import { UserReferralDashboard } from "@/pages/user/referrals/UserReferralDashboard";
import { referralFetch } from "@/lib/referralApi";

export const UserReferrals: React.FC = () => {
  const [status, setStatus] = useState<"loading" | "active" | "program">("loading");

  useEffect(() => {
    let active = true;
    referralFetch("/api/referrals/access")
      .then((res) => {
        if (!active) return;
        setStatus(res?.account?.status === "active" ? "active" : "program");
      })
      .catch(() => {
        if (!active) return;
        setStatus("program");
      });
    return () => {
      active = false;
    };
  }, []);

  if (status === "loading") {
    return (
      <UserPanelGate pageTitle="Referral Program" module="referrals">
        <PanelLoadingState label="Checking partner referral access..." />
      </UserPanelGate>
    );
  }

  return status === "active" ? <UserReferralDashboard /> : <UserReferralProgramPage />;
};

export default UserReferrals;
