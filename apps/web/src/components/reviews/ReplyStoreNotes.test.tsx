import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReplyFooter } from "./ReplyStoreNotes";
import { storeReplyAccess } from "./store-reply-access";

const footer = (access: ReturnType<typeof storeReplyAccess>) =>
  renderToStaticMarkup(
    <ReplyFooter access={access} store="APP_STORE" posted={false} />,
  );

describe("ReplyFooter", () => {
  it("claims nothing about the store while the connections load", () => {
    expect(footer(storeReplyAccess(undefined, "APP_STORE"))).toBe("");
  });

  it("explains why posting is unavailable when the instance has no store connections", () => {
    const html = footer(
      storeReplyAccess({ available: false, connections: [] }, "APP_STORE"),
    );
    expect(html).toContain(
      "Store connections are off on this instance, so replies cannot be posted from here. Paste the reply in App Store Connect.",
    );
    expect(html).not.toContain("never writes to the store");
  });
});
