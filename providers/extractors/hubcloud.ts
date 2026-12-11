import { throwProviderError } from "../providerErrors";
import { ProviderContext } from "../types";
import { gofileExtractor } from "./gofile";

const hubcloudDecode = function (value: string) {
  if (value === undefined) {
    return "";
  }
  return atob(value.toString());
};

const extractUrlFromScript = (html: string): string => {
  const doubleAtobMatch = html.match(
    /(?:var|let|const)\s+\w+\s*=\s*atob\(atob\(['"]([^'"]+)['"]\)\)/,
  );
  if (doubleAtobMatch?.[1]) {
    return atob(atob(doubleAtobMatch[1]));
  }
  const plainMatch = html.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/);
  return (
    hubcloudDecode(plainMatch?.[1]?.split("r=")?.[1] ?? "") ||
    plainMatch?.[1] ||
    ""
  );
};

const getPixelDrainUrl = (html: string) => {
  const match = html.match(/var\s+pxl\s*=\s*['"]([^'"]+)['"];?/i);
  return match?.[1] || "";
};

const getRedirectedPixelDrainUrl = (
  ...htmlSources: Array<string | undefined>
) => {
  for (const html of htmlSources) {
    if (!html) {
      continue;
    }

    const redirectedUrl = getPixelDrainUrl(html);
    if (redirectedUrl) {
      return redirectedUrl;
    }
  }

  return "";
};



async function resolveGofileLink(
  gofileLink: string,
  axios: any,
  providerContext?: any,
) {
  try {
    const gofileUrl = new URL(gofileLink);
    const id = gofileUrl.pathname.split("/").filter(Boolean).pop();
    if (!id) return null;
    const gfResult = await gofileExtractor(id, axios, providerContext);
    if (!gfResult?.link || !gfResult?.token) return null;
    return {
      server: "Gofile",
      link: gfResult.link,
      type: "mkv",
      headers: {
        Referer: "https://gofile.io/",
        Cookie: `accountToken=${gfResult.token}`,
      },
    };
  } catch (error) {
    console.log("hubcloudExtractor: resolveGofileLink error:", error);
    return null;
  }
}

export async function hubcloudExtractor(
  link: string,
  signal: AbortSignal,
  axios: any,
  cheerio: any,
  headers: Record<string, string>,
  providerContext?: ProviderContext,
  isDownload?: boolean,
  providerValue?: string,
) {
  try {
    if (!headers["Cookie"]) {
      headers["Cookie"] =
        "ext_name=ojplmecpdpgccookcobabopnaifgidhf; xla=s4t; cf_clearance=woQrFGXtLfmEMBEiGUsVHrUBMT8s3cmguIzmMjmvpkg-1770053679-1.2.1.1-xBrQdciOJsweUF6F2T_OtH6jmyanN_TduQ0yslc_XqjU6RcHSxI7.YOKv6ry7oYo64868HYoULnVyww536H2eVI3R2e4wKzsky6abjPdfQPxqpUaXjxfJ02o6jl3_Vkwr4uiaU7Wy596Vdst3y78HXvVmKdIohhtPvp.vZ9_L7wvWdce0GRixjh_6JiqWmWMws46hwEt3hboaS1e1e4EoWCvj5b0M_jVwvSxBOAW5emFzvT3QrnRh4nyYmKDERnY";
    }
    console.log("hubcloudExtractor", link);
    // console.log("headers", headers);
    const baseUrl = link.split("/").slice(0, 3).join("/");
    const streamLinks: any[] = [];
    const openWebView = providerContext?.openWebView;

    let vLinkRes: any;
    try {
      vLinkRes = await axios(`${link}`, { headers, signal, timeout: 10000 });
    } catch (error: any) {
      if (error.response?.status === 403) {
        if (openWebView) {
          console.log(
            `hubcloudExtractor: WAF detected (403) for ${link}, using solver...`,
          );
          const cleanHeaders = { ...headers, Referer: baseUrl };


          const wafResult = await openWebView(baseUrl, {
            title: "Solve the captcha below and click done",
            description: "Required to bypass anti-bot protection.",
            headers: cleanHeaders,
            waitForCookie: "cf_clearance",
            force: true,
          });
          if (wafResult.userAgent) headers["User-Agent"] = wafResult.userAgent;
          headers["Cookie"] =
            (headers["Cookie"] ? headers["Cookie"] + "; " : "") +
            wafResult.cookies;
          vLinkRes = await axios(`${link}`, { headers, signal, timeout: 10000 });
        } else {
          console.log(
            `hubcloudExtractor: 403 Forbidden for ${link}, but openWebView solver is not available!`,
          );
          throw error;
        }
      } else {
        throw error;
      }
    }

    const vLinkText = vLinkRes.data;
    const $vLink = cheerio.load(vLinkText);

    // Check if initial page contains any direct Gofile download button/links
    const vLinkGofileBtns = $vLink("a[href*='gofile.io']").toArray();
    if (vLinkGofileBtns.length > 0) {
      const gfResults = await Promise.allSettled(
        vLinkGofileBtns.map(el => {
          const gfHref = $vLink(el).attr("href");
          return gfHref ? resolveGofileLink(gfHref, axios, providerContext) : Promise.resolve(null);
        }),
      );
      for (const r of gfResults) {
        if (r.status === "fulfilled" && r.value && !streamLinks.some((s) => s.link === r.value.link)) {
          streamLinks.push(r.value);
        }
      }
    }

    let vcloudLink =
      extractUrlFromScript(vLinkText) ||
      $vLink(".fa-file-download.fa-lg").parent().attr("href") ||
      link;
    console.log("vcloudLink", vcloudLink);
    if (vcloudLink?.startsWith("/")) {
      vcloudLink = `${baseUrl}${vcloudLink}`;
      console.log("New vcloudLink", vcloudLink);
    }

    // If vcloudLink is directly a Gofile URL
    if (vcloudLink?.includes("gofile.io")) {
      const gfStream = await resolveGofileLink(vcloudLink, axios, providerContext);
      if (gfStream && !streamLinks.some((s) => s.link === gfStream.link)) {
        streamLinks.push(gfStream);
      }
    }

    let vcloudText = "";
    if (vcloudLink && !vcloudLink.includes("gofile.io") && vcloudLink !== link) {
      try {
        const vcloudRes = await axios.get(vcloudLink, { headers, signal, timeout: 10000 });
        vcloudText = vcloudRes.data;
      } catch (error: any) {
        if (error.response?.status === 403 && openWebView) {
          console.log(
            `hubcloudExtractor: WAF detected (403) for ${vcloudLink}, using solver...`,
          );
          const vcloudBaseUrl = vcloudLink.split("/").slice(0, 3).join("/");
          const cleanHeaders2 = { ...headers, Referer: vcloudBaseUrl };


          const wafResult = await openWebView(vcloudBaseUrl, {
            title: "Solve the captcha below and click done",
            description: "Required to bypass anti-bot protection.",
            headers: cleanHeaders2,
            waitForCookie: "cf_clearance",
            force: true,
          });
          if (wafResult.userAgent) headers["User-Agent"] = wafResult.userAgent;
          headers["Cookie"] =
            (headers["Cookie"] ? headers["Cookie"] + "; " : "") +
            wafResult.cookies;
          const retryRes = await axios.get(vcloudLink, { headers, signal, timeout: 10000 });
          vcloudText = retryRes.data;
        } else {
          throw error;
        }
      }
    }
    const $ = cheerio.load(vcloudText);
    // console.log("vcloudRes", $.text());

    const linkClass = $(".btn-success.btn-lg.h6,.btn-danger,.btn-secondary").toArray();
    const resolveMirrorLink = async (btnLink: string): Promise<void> => {
      let resolved = btnLink;
      switch (true) {
        case resolved?.includes("pixeld"):
          console.log("Pixeldrain link found:", resolved);
          if (!resolved?.includes("api")) {
            const redirectedPixelDrainUrl = getRedirectedPixelDrainUrl(
              vLinkText,
              vcloudText,
            );
            if (redirectedPixelDrainUrl) {
              console.log(
                "Special case for token negn6f",
                redirectedPixelDrainUrl,
              );
              resolved = redirectedPixelDrainUrl;
            }

            const token = resolved.split("/").pop()?.split("?")[0];
            const pdBase = resolved.split("/").slice(0, -2).join("/");
            resolved = `${pdBase}/api/file/${token}?download`;
          }
          streamLinks.push({ server: "Pixeldrain", link: resolved, type: "mkv" });
          break;

        case resolved?.includes(".dev") && !resolved?.includes("/?id="):
          streamLinks.push({ server: "CF Worker", link: resolved, type: "mkv" });
          break;

        case resolved?.includes("hubcloud") || resolved?.includes("/?id="):
          try {
            let newLink = resolved;
            const fastCtrl = new AbortController();
            const onParentAbort = () => fastCtrl.abort();
            signal?.addEventListener?.("abort", onParentAbort, { once: true });
            const fastTimer = setTimeout(() => fastCtrl.abort(), 4500);
            try {
              if (typeof fetch !== "undefined") {
                try {
                  const fRes = await fetch(resolved, {
                    headers,
                    signal: fastCtrl.signal,
                    redirect: "follow",
                  });
                  if (fRes.url && fRes.url.includes("googleusercontent")) {
                    newLink = fRes.url.split("?link=")[1] || fRes.url;
                  } else if (fRes.url && fRes.url !== resolved) {
                    newLink = fRes.url;
                  }
                } catch {}
              }

              if (!newLink.includes("googleusercontent") && !fastCtrl.signal.aborted) {
                try {
                  const res1 = await axios.get(newLink, {
                    headers,
                    signal: fastCtrl.signal,
                    timeout: 4000,
                    maxRedirects: 0,
                    validateStatus: (s: number) => s >= 200 && s < 400,
                  });
                  if (res1.headers?.["location"]) {
                    newLink = res1.headers["location"];
                  }
                  if (newLink.includes("googleusercontent")) {
                    newLink = newLink.split("?link=")[1] || newLink;
                  } else if (newLink.includes("http") && !fastCtrl.signal.aborted) {
                    const res2 = await axios.get(newLink, {
                      headers,
                      signal: fastCtrl.signal,
                      timeout: 4000,
                      maxRedirects: 0,
                      validateStatus: (s: number) => s >= 200 && s < 400,
                    });
                    if (res2.headers?.["location"]) {
                      const loc2 = res2.headers["location"];
                      newLink = loc2.includes("?link=") ? loc2.split("?link=")[1] : loc2;
                    }
                  }
                } catch {}
              }
            } finally {
              clearTimeout(fastTimer);
              signal?.removeEventListener?.("abort", onParentAbort);
            }

            if (newLink.includes("?link=")) {
              newLink = newLink.split("?link=")[1] || newLink;
            }

            streamLinks.push({
              server: "GDrive (download only)",
              link: newLink,
              type: "mkv",
            });
          } catch (error) {
            console.log("hubcloudExtractor error in hubcloud link: ", error);
          }
          break;

        case resolved?.includes("gofile.io"):
          try {
            const gfStream = await resolveGofileLink(resolved, axios, providerContext);
            if (gfStream && !streamLinks.some((s) => s.link === gfStream.link)) {
              streamLinks.push(gfStream);
            }
          } catch (error) {
            console.log("hubcloudExtractor error in gofile link: ", error);
          }
          break;

        case resolved?.includes("cloudflarestorage"):
          streamLinks.push({ server: "CF Storage", link: resolved, type: "mkv" });
          break;

        case resolved?.includes("fastdl") || resolved?.includes("fsl."):
          streamLinks.push({ server: "FastDl", link: resolved, type: "mkv" });
          break;

        case resolved.includes("hubcdn") && !resolved.includes("/?id="):
          streamLinks.push({
            server: "HubCdn",
            link: resolved,
            type: "mkv",
          });
          break;

        default:
          if (resolved?.includes(".mkv") || resolved?.includes("?token=")) {
            streamLinks.push({ server: "CF Worker", link: resolved, type: "mkv" });
          }
          break;
      }
    };

    await Promise.allSettled(
      linkClass.map(el => {
        const href = $(el).attr("href") || "";
        return href ? resolveMirrorLink(href) : Promise.resolve();
      }),
    );

    let preferredServer = "auto";
    try {
      const specificKey = providerValue
        ? `${providerValue}_preferredDownloadServer`
        : "";
      preferredServer = (
        (specificKey
          ? await providerContext?.kvStore?.get<string>(specificKey)
          : undefined) ||
        (await providerContext?.kvStore?.get<string>("preferredDownloadServer")) ||
        "auto"
      )
        .toLowerCase()
        .trim();
    } catch { }

    const getPriority = (serverName: string = "") => {
      const s = serverName.toLowerCase();
      if (
        isDownload &&
        preferredServer !== "auto" &&
        preferredServer !== "" &&
        s.includes(preferredServer)
      ) {
        return 0;
      }
      if (isDownload) {
        if (s.includes("cf storage") || s.includes("storage") || s.includes("resumable")) return 1;
        if (s.includes("gdrive") || s.includes("google") || s.includes("instant")) return 2;
        if (s.includes("pixeldrain")) return 3;
        if (s.includes("gofile")) return 4;
        if (s.includes("fastdl") || s.includes("fsl")) return 5;
        if (s.includes("hubcdn")) return 6;
        if (s.includes("cf worker") || s.includes("worker") || s.includes("fast cloud")) return 8;
        return 10;
      } else {
        if (s.includes("cf storage") || s.includes("storage")) return 1;
        if (s.includes("cf worker") || s.includes("worker") || s.includes("fast cloud")) return 2;
        if (s.includes("gofile")) return 3;
        if (s.includes("pixeldrain")) return 4;
        if (s.includes("fastdl") || s.includes("fsl")) return 5;
        if (s.includes("hubcdn")) return 6;
        if (s.includes("gdrive") || s.includes("google")) return 7;
        return 10;
      }
    };

    streamLinks.sort((a, b) => getPriority(a.server) - getPriority(b.server));



    console.log("streamLinks", streamLinks);
    return streamLinks;
  } catch (error: any) {
    throwProviderError("HubCloud", `extract ${link}`, error);
  }
}
