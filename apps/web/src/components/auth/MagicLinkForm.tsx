"use client";

import { MailCheckIcon } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  RESEND_COOLDOWN_SECONDS,
  SAVE_WORK_RESEND,
  SAVE_WORK_SENDING,
  SAVE_WORK_SENT_TITLE,
  SAVE_WORK_SUBMIT,
  SAVE_WORK_SUBTITLE,
  SAVE_WORK_TITLE,
  SAVE_WORK_USE_DIFFERENT_EMAIL,
} from "@/lib/auth/magic-link-copy";
import { useMagicLinkRequest, type MagicLinkRequestState } from "@/lib/auth/use-flock-auth";

export type MagicLinkFormProps = {
  /*
    Prefix for the input's id, so two forms on one page never share an id.
  */
  idPrefix: string;
  /*
    Where the link brings the person back to. Defaults to the sign-in
    landing page.
  */
  returnTo?: string;
  title?: string;
  description?: string;
  /*
    Optional small print under the button, for example a note for people
    who already have an account.
  */
  helper?: ReactNode;
  /*
    Second sentence of the sent state, after "We sent a link to …".
  */
  sentDescription?: string;
};

/*
  The one "email me a link" form. Idle, sending, failed and sent all look the
  same wherever it appears (the save card, the account menus, the login
  card); a surface only chooses its heading and helper line.
*/
export function MagicLinkForm({
  idPrefix,
  returnTo,
  title = SAVE_WORK_TITLE,
  description = SAVE_WORK_SUBTITLE,
  helper,
  sentDescription,
}: MagicLinkFormProps) {
  const { request, send, reset } = useMagicLinkRequest();
  const [email, setEmail] = useState("");
  const [sentAtMs, setSentAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  /*
    The address a Resend is going to. While it is in flight the sent state
    stays on screen instead of flashing back to the empty form.
  */
  const [resendingEmail, setResendingEmail] = useState<string | null>(null);

  async function sendAndTrack(address: string) {
    const settled = await send({ email: address, returnTo });
    setResendingEmail(null);
    if (settled.status === "sent") {
      const sentAt = Date.now();
      setSentAtMs(sentAt);
      setNowMs(sentAt);
    }
  }

  const isResending = request.status === "sending" && resendingEmail !== null;
  const visibleRequest: MagicLinkRequestState =
    isResending && resendingEmail !== null ? { status: "sent", email: resendingEmail } : request;

  const resendInSeconds =
    sentAtMs === null
      ? 0
      : Math.max(0, RESEND_COOLDOWN_SECONDS - Math.floor((nowMs - sentAtMs) / 1000));

  useEffect(() => {
    if (request.status !== "sent" || resendInSeconds === 0) {
      return;
    }
    const timer = window.setTimeout(() => setNowMs(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [request.status, resendInSeconds]);

  return (
    <MagicLinkFormView
      idPrefix={idPrefix}
      title={title}
      description={description}
      helper={helper}
      sentDescription={sentDescription}
      email={email}
      request={visibleRequest}
      resendInSeconds={isResending ? RESEND_COOLDOWN_SECONDS : resendInSeconds}
      onEmailChange={(value) => {
        setEmail(value);
        /*
          A stale "Enter your email" under a field the person is already
          typing in is feedback about the past.
        */
        if (request.status === "failed") {
          reset();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void sendAndTrack(email);
      }}
      onUseDifferentEmail={() => {
        setSentAtMs(null);
        reset();
      }}
      onResend={() => {
        if (request.status === "sent") {
          setResendingEmail(request.email);
          setEmail(request.email);
          void sendAndTrack(request.email);
        }
      }}
    />
  );
}

export type MagicLinkFormViewProps = {
  idPrefix: string;
  title: string;
  description: string;
  helper?: ReactNode;
  sentDescription?: string;
  email: string;
  request: MagicLinkRequestState;
  resendInSeconds: number;
  onEmailChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onUseDifferentEmail: () => void;
  onResend: () => void;
};

/*
  Every visible state as a pure function of props, which is what the tests
  render.
*/
export function MagicLinkFormView(props: MagicLinkFormViewProps) {
  const { request } = props;

  if (request.status === "sent") {
    const isResendWaiting = props.resendInSeconds > 0;
    return (
      <div className="flex gap-3" role="status">
        <MailCheckIcon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-semibold text-foreground">{SAVE_WORK_SENT_TITLE}</h2>
            <p className="text-sm text-muted-foreground">
              We sent a link to{" "}
              <strong className="font-semibold break-all text-foreground">{request.email}</strong>.
              {props.sentDescription === undefined ? null : ` ${props.sentDescription}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={props.onUseDifferentEmail}>
              {SAVE_WORK_USE_DIFFERENT_EMAIL}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isResendWaiting}
              onClick={props.onResend}
            >
              {isResendWaiting
                ? `${SAVE_WORK_RESEND} in ${props.resendInSeconds}s`
                : SAVE_WORK_RESEND}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isSending = request.status === "sending";
  const inputId = `${props.idPrefix}-email`;
  const errorId = `${props.idPrefix}-email-error`;
  const errorMessage = request.status === "failed" ? request.message : null;

  return (
    <form className="flex flex-col gap-3" onSubmit={props.onSubmit} noValidate>
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold text-foreground">{props.title}</h2>
        <p className="text-sm text-muted-foreground">{props.description}</p>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={inputId} className="sr-only">
          Email
        </Label>
        <Input
          id={inputId}
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={props.email}
          onChange={(event) => props.onEmailChange(event.target.value)}
          disabled={isSending}
          aria-invalid={errorMessage === null ? undefined : true}
          aria-describedby={errorMessage === null ? undefined : errorId}
        />
        {/*
          The live region is always mounted so a screen reader announces the
          error when it lands, but it takes no height while empty. Reserving
          a line for it left an odd empty band between the field and the
          button on every surface; the button moving down one line when an
          error does appear is the better trade.
        */}
        <p id={errorId} role="alert" className="text-sm leading-5 text-destructive empty:-mt-1">
          {errorMessage}
        </p>
      </div>
      <Button type="submit" disabled={isSending} aria-busy={isSending || undefined}>
        {isSending ? SAVE_WORK_SENDING : SAVE_WORK_SUBMIT}
      </Button>
      {props.helper === undefined ? null : (
        <p className="text-xs text-muted-foreground">{props.helper}</p>
      )}
    </form>
  );
}
