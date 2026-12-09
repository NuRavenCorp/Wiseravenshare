import React from "react";
import LegalLayout, { LegalSection } from "@/components/legal/LegalLayout";

const EFFECTIVE_DATE = "December 9, 2026";
const CONTACT_EMAIL = "support@wiseravenshare.com";
const COMPANY_NAME = "NuRavenCorp LLC";
const PLATFORM = "WiseRavenShare";

export default function Privacy() {
  return (
    <LegalLayout
      title="WiseRavenShare Privacy Policy"
      subtitle="How WiseRavenShare collects, uses, and protects your information."
      lastUpdated={EFFECTIVE_DATE}
    >
      <LegalSection title="1. Introduction">
        <p>
          {PLATFORM} (&ldquo;{PLATFORM},&rdquo; &ldquo;we,&rdquo; &ldquo;us,&rdquo; or &ldquo;the Platform&rdquo;) is operated by {COMPANY_NAME}, a
          creator-focused media platform offering AI-verified truth scoring, music production, multi-camera
          podcasting, community sharing, karaoke, and tiered creator rewards. This Privacy Policy explains what
          information we collect, why we collect it, how we use it, with whom we share it, and the choices you
          have. By creating an account or using any feature of the Platform, you agree to this Privacy Policy.
        </p>
        <p>
          If you have questions, contact us at:{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">{CONTACT_EMAIL}</a>
        </p>
      </LegalSection>

      <LegalSection title="2. Information We Collect">
        <p><strong className="text-foreground">a. Account information</strong></p>
        <p>
          When you register, we collect your name, email address, username, and password (or authentication
          token if you use single sign-on). We use this to create and manage your account.
        </p>

        <p><strong className="text-foreground">b. Profile information</strong></p>
        <p>Display name, bio, avatar, cover image, location, and website links you voluntarily provide.</p>

        <p><strong className="text-foreground">c. Content you create or upload</strong></p>
        <p>
          Posts, media files (music, video, photos), podcasts, karaoke sessions, jam sessions, comments,
          direct messages, and any other material you create, upload, or share on the Platform.
        </p>

        <p><strong className="text-foreground">d. Usage and device data</strong></p>
        <p>
          IP address, browser type, device identifiers, operating system, pages visited, features used,
          timestamps, and approximate geographic location (derived from IP). We use this data to operate,
          secure, and improve the Platform.
        </p>

        <p><strong className="text-foreground">e. Payment information</strong></p>
        <p>
          When you purchase subscriptions, premium content, or creator upgrades, billing is processed by
          Stripe, Inc. We receive only a payment confirmation and partial billing details (last four digits,
          card type, expiry). We do not store full card numbers on our servers.
        </p>

        <p><strong className="text-foreground">f. Data from third-party sign-in and connected services</strong></p>
        <p>
          We support sign-in and optional integrations via Google, Apple, Microsoft, Facebook, TikTok,
          LinkedIn, Instagram, and Spotify. When you authorize a connection, we receive only the data
          covered by the specific permission scopes you grant. See Section 4 for Google-specific disclosures.
        </p>
      </LegalSection>

      <LegalSection title="3. How We Use Your Information">
        <p>We use the information we collect to:</p>
        <ul className="list-disc pl-6 space-y-1.5">
          <li>Create, operate, and secure your account and your content on the Platform.</li>
          <li>Analyze and truth-score content you publish using our AI verification engine.</li>
          <li>Process payments, issue creator rewards (WiseCoins), and manage subscriptions.</li>
          <li>
            Send transactional messages (account verification, security alerts, payment receipts) and
            service announcements. You may opt out of non-essential communications at any time.
          </li>
          <li>Generate aggregated, de-identified analytics about how the Platform is used.</li>
          <li>Detect, investigate, and prevent fraud, abuse, spam, and policy violations.</li>
          <li>Comply with applicable laws, regulations, and legal processes.</li>
          <li>Improve and develop new features, services, and products.</li>
        </ul>
        <p>
          We do not use your personal information for purposes beyond those stated here without obtaining
          your separate consent.
        </p>
      </LegalSection>

      <LegalSection title="4. Google API Services — Limited Use Disclosure">
        <p>
          {PLATFORM}&rsquo;s use of information received from Google APIs complies with the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>

        <p><strong className="text-foreground">What Google data we access and why</strong></p>
        <ul className="list-disc pl-6 space-y-1.5">
          <li>
            <strong className="text-foreground">Google Sign-In</strong> &mdash; We request your Google
            account email address and basic profile (name, profile picture) solely to authenticate you and
            populate your {PLATFORM} profile. We do not access your Google contacts, Drive files, Gmail, or
            any other Google service unless you explicitly grant that permission below.
          </li>
          <li>
            <strong className="text-foreground">Google Drive (optional)</strong> &mdash; If you choose to
            connect Google Drive, we request read access to files you explicitly select so you can import
            media for use on the Platform. We do not scan, index, or retain your Drive files beyond the
            specific files you select for import.
          </li>
          <li>
            <strong className="text-foreground">Google Calendar (optional)</strong> &mdash; If you connect
            Google Calendar, we request read/write access to your calendars so we can display and schedule
            events related to your creator activities. We do not read or modify calendar data for any
            purpose beyond this feature.
          </li>
          <li>
            <strong className="text-foreground">YouTube (optional)</strong> &mdash; If you connect YouTube,
            we request access to your channel information and video metadata solely to surface your YouTube
            content on your {PLATFORM} profile and sync your creator activity.
          </li>
        </ul>

        <p><strong className="text-foreground">How we handle Google user data</strong></p>
        <ul className="list-disc pl-6 space-y-1.5">
          <li>
            We use Google user data only for the specific purpose for which it was granted and as disclosed
            to you at the time of authorization. We do not use Google user data for serving advertisements.
          </li>
          <li>
            We do not sell, rent, or transfer Google user data to third parties, except as necessary to
            provide the requested feature (e.g., our infrastructure providers operating under strict
            confidentiality obligations).
          </li>
          <li>
            We do not allow humans to read Google user data except: (a) with your express consent; (b) as
            necessary for security or to investigate a complaint; (c) to comply with applicable law; or
            (d) where data is aggregated and de-identified.
          </li>
          <li>
            Google user data is stored only as long as needed for the feature you have enabled. You may
            revoke access at any time through your Google Account settings at{" "}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              myaccount.google.com/permissions
            </a>
            {" "}or by disconnecting the integration in your {PLATFORM} profile settings.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="5. AI Truth Scoring and Content Analysis">
        <p>
          Content you publish may be processed by automated systems that compute a truth score, assess
          music characteristics (tempo, key, acoustic fingerprint), and generate verification reports.
          These analyses are displayed on your content and profile. You may challenge a truth score through
          the community challenge workflow. Analysis results derive from your content and are not shared
          with additional parties beyond what is necessary to operate this feature.
        </p>
      </LegalSection>

      <LegalSection title="6. How We Share Your Information">
        <p>We share information only as described below. We do not sell your personal information.</p>
        <ul className="list-disc pl-6 space-y-1.5">
          <li>
            <strong className="text-foreground">Public content:</strong> posts, media, and profile details
            you choose to publish may be visible to other users and, where you set visibility to public,
            to anyone on the internet.
          </li>
          <li>
            <strong className="text-foreground">Service providers:</strong> trusted processors that help us
            operate the Platform, including Stripe (payments), Cloudflare (CDN, edge security),
            DigitalOcean (hosting), Google (sign-in, analytics, cloud services), AssemblyAI (audio
            transcription), and similar vendors. Each is contractually bound to protect your data and use
            it only as directed by us.
          </li>
          <li>
            <strong className="text-foreground">Legal requirements:</strong> when required by law, court
            order, subpoena, or to protect the rights, safety, or property of {PLATFORM}, our users, or
            the public.
          </li>
          <li>
            <strong className="text-foreground">Business transfers:</strong> in connection with a merger,
            acquisition, financing, or sale of all or a portion of our business or assets, your information
            may be transferred to the acquiring entity, subject to confidentiality obligations.
          </li>
          <li>
            <strong className="text-foreground">With your consent:</strong> for any purpose you explicitly
            authorize at the time of disclosure.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="7. Cookies and Tracking Technologies">
        <p>
          We use cookies and similar technologies (local storage, session tokens, pixel tags) to operate
          the Platform, preserve your session, remember your preferences, and understand usage patterns.
          We use Google Analytics and Google Tag Manager for aggregated usage analytics.
        </p>
        <p>
          You can control cookies through your browser settings. Disabling certain cookies may affect
          Platform functionality. See our{" "}
          <a href="/cookies" className="text-primary underline hover:text-primary/80">Cookie Policy</a>
          {" "}for details and opt-out controls.
        </p>
      </LegalSection>

      <LegalSection title="8. Data Retention and Deletion">
        <p>
          We retain your account information and content for as long as your account is active or as
          needed to provide our services. You may request deletion of your account and associated data
          at any time by contacting us at{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">{CONTACT_EMAIL}</a>.
        </p>
        <p>
          Upon a deletion request, we will delete or anonymize your personal information within 30 days,
          except where we are required to retain it for legal, tax, or regulatory compliance, fraud
          prevention, or other legitimate business purposes. Backups may persist for up to 90 additional
          days before being overwritten.
        </p>
        <p>
          Google API data is deleted or de-identified promptly when you revoke the relevant integration
          or delete your account, subject to the same legal retention exceptions above.
        </p>
      </LegalSection>

      <LegalSection title="9. Your Privacy Rights">
        <p>
          Depending on where you live, you may have specific rights regarding your personal information.
          Regardless of jurisdiction, we honor the following requests submitted to{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">{CONTACT_EMAIL}</a>:
        </p>
        <ul className="list-disc pl-6 space-y-1.5">
          <li>
            <strong className="text-foreground">Access:</strong> request a copy of the personal data we
            hold about you.
          </li>
          <li>
            <strong className="text-foreground">Correction:</strong> request correction of inaccurate or
            incomplete information.
          </li>
          <li>
            <strong className="text-foreground">Deletion:</strong> request deletion of your personal
            information (subject to legal exceptions).
          </li>
          <li>
            <strong className="text-foreground">Portability:</strong> request your data in a
            machine-readable format where technically feasible.
          </li>
          <li>
            <strong className="text-foreground">Restriction / Objection:</strong> object to or request
            restriction of certain processing activities.
          </li>
          <li>
            <strong className="text-foreground">Withdraw consent:</strong> withdraw consent at any time
            where processing is consent-based, without affecting the lawfulness of prior processing.
          </li>
        </ul>

        <p><strong className="text-foreground">California residents (CCPA)</strong></p>
        <p>
          California residents have the right to know what personal information we collect and how it is
          used or disclosed, to request deletion, and to opt out of the sale of personal information.
          We do not sell personal information. To exercise your CCPA rights, contact us at{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">{CONTACT_EMAIL}</a>.
        </p>

        <p><strong className="text-foreground">EU / EEA / UK residents (GDPR)</strong></p>
        <p>
          If you are located in the European Economic Area or UK, our legal bases for processing personal
          data include: performance of a contract (providing the Platform), legitimate interests (security,
          fraud prevention, analytics), compliance with legal obligations, and your consent where required.
          You have the right to lodge a complaint with your local data protection authority.
        </p>
      </LegalSection>

      <LegalSection title="10. Children&rsquo;s Privacy">
        <p>
          The Platform is not directed to children under 13 (or the minimum age required in your
          jurisdiction), and we do not knowingly collect personal information from children. If we learn
          that we have inadvertently collected information from a child under the applicable age threshold,
          we will take steps to delete it promptly. If you believe a child has provided us with personal
          information, please contact us at{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">{CONTACT_EMAIL}</a>.
        </p>
      </LegalSection>

      <LegalSection title="11. Security">
        <p>
          We implement reasonable administrative, technical, and physical safeguards to protect your
          personal information from unauthorized access, disclosure, alteration, and destruction. These
          measures include TLS encryption in transit, access controls, regular security reviews, and
          infrastructure provided by enterprise-grade cloud providers (Cloudflare, DigitalOcean).
        </p>
        <p>
          No method of transmission over the internet or electronic storage is completely secure. We cannot
          guarantee absolute security. If you discover a security vulnerability, please report it
          responsibly to{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">{CONTACT_EMAIL}</a>.
        </p>
      </LegalSection>

      <LegalSection title="12. International Data Transfers">
        <p>
          {PLATFORM} is operated from the United States. If you access the Platform from outside the U.S.,
          your information will be transferred to and processed in the United States, where data protection
          laws may differ from those in your home country. By using the Platform, you consent to this
          transfer. Where required by applicable law, we implement appropriate safeguards (such as standard
          contractual clauses) for cross-border transfers of personal data.
        </p>
      </LegalSection>

      <LegalSection title="13. Third-Party Links and Services">
        <p>
          The Platform may contain links to third-party websites or embed third-party services (e.g.,
          YouTube, Spotify, social media platforms). This Privacy Policy does not apply to those third
          parties. We encourage you to read their privacy policies before providing them with any personal
          information.
        </p>
      </LegalSection>

      <LegalSection title="14. Changes to This Policy">
        <p>
          We may update this Privacy Policy from time to time. We will post the revised policy on this
          page with an updated &ldquo;Last updated&rdquo; date. For material changes, we will also provide
          notice through in-app notification or email (at the address associated with your account) at
          least 7 days before the change takes effect. Continued use of the Platform after the effective
          date of a material change constitutes your acceptance of the revised policy.
        </p>
      </LegalSection>

      <LegalSection title="15. Contact Us">
        <p>
          For questions, requests, or concerns about this Privacy Policy or our data practices, please
          contact us:
        </p>
        <ul className="list-none space-y-1.5">
          <li>
            <strong className="text-foreground">Email:</strong>{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">{CONTACT_EMAIL}</a>
          </li>
          <li><strong className="text-foreground">Company:</strong> {COMPANY_NAME}</li>
          <li>
            <strong className="text-foreground">Platform:</strong> {PLATFORM} &mdash;{" "}
            <a href="https://wiseravenshare.com" className="text-primary underline">
              wiseravenshare.com
            </a>
          </li>
        </ul>
        <p>
          We will respond to all legitimate privacy requests within 30 days or within any shorter period
          required by applicable law.
        </p>
      </LegalSection>
    </LegalLayout>
  );
}