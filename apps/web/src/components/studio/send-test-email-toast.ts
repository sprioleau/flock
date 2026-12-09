import { toast } from "@/components/ui/toast";
import { describeSentRecipients, type SendTestEmailResult } from "./send-test-email-client";

/*
  The toast for a finished send. A success names where it went. A bad
  address is a field error that the form shows beside the field, so it gets
  no toast; any other failure stopped the send itself and does.
*/
export function announceTestSendResult(result: SendTestEmailResult) {
  if (result.isSent) {
    toast.success("Test email sent", { description: describeSentRecipients(result.recipients) });
    return;
  }
  if (result.kind !== "invalid_recipient") {
    toast.error("Test email not sent", { description: result.message });
  }
}
