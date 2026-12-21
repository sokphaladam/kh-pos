import moment from "moment-timezone";

export class Formatter {
  /**
   * Canonical phone for storage: Cambodian local digits with a leading 0
   * ("0969372348"). Accepts 0969372348, 969372348, 855969372348,
   * +855 96 937 2348, (855)969372348. "" when there are no digits.
   */
  static normalizePhone(input: string | null | undefined): string {
    let digits = String(input ?? "").replace(/\D/g, "");
    // Country code only when the number is long enough to carry it, so a local
    // "085 5xx xxx" keeps its 855.
    if (digits.startsWith("855") && digits.length >= 11) digits = digits.slice(3);
    digits = digits.replace(/^0+/, "");
    return digits ? "0" + digits : "";
  }

  /** 0 + 8 or 9 digits after normalizing. */
  static isValidPhone(input: string | null | undefined): boolean {
    return /^0\d{8,9}$/.test(Formatter.normalizePhone(input));
  }

  /** Display form "096 937 2348" / "012 345 678"; unknown input is returned as is. */
  static formatPhone(input: string | null | undefined): string {
    const n = Formatter.normalizePhone(input);
    if (!/^0\d{8,9}$/.test(n)) return String(input ?? "");
    return `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
  }

  static trimPhoneNumber(str: string): string {
    let phone = str.trim();

    if (phone.length > 8) {
      // prevent trimming 085 5....
      if (phone.substring(0, 4) == "+855") {
        phone = phone.substring(4); // +TRIM 855
      } else if (phone.substring(0, 3) == "855") {
        phone = phone.substring(3); // +TRIM 855
      }
    }

    phone = phone.replace(/^0/, ""); // TRIM 0

    return phone;
  }

  static dateTime(datetime: unknown): string | null {
    if (!datetime) return null;
    return moment(datetime).format("YYYY-MM-DD HH:mm");
  }

  static date(date: unknown): string | null {
    if (date === null) return null;
    return moment(date).format("YYYY-MM-DD");
  }

  static utc(): number {
    return (Date.now() / 1000) | 0;
  }

  static utcFromDate(date: Date | string | null | undefined) {
    if (!date) return null;
    return Math.floor(new Date(date).getTime() / 1000);
  }

  /**
   * Get the current time in +7 timezone
   */
  static toDbDateTime(value: unknown): string | null {
    // DATETIME columns may come back from mysql2 as strings or Date objects;
    // normalise to the "YYYY-MM-DD HH:mm:ss" strings we store and compare.
    if (!value) return null;
    if (typeof value === "string") return value;
    return moment(value as Date).format("YYYY-MM-DD HH:mm:ss");
  }

  static getNowDateTime(): string {
    return moment().tz("Asia/Phnom_Penh").format("YYYY-MM-DD HH:mm:ss");
  }

  static getNowDate(): string {
    return moment().tz("Asia/Phnom_Penh").format("YYYY-MM-DD");
  }

  static getLast30DaysDateTime(): string {
    return moment()
      .subtract(30, "days")
      .tz("Asia/Phnom_Penh")
      .format("YYYY-MM-DD HH:mm:ss");
  }

  static addDateToNow(
    value: number,
    dateType: "day" | "month" | "year",
  ): string {
    return moment()
      .add(value, dateType)
      .tz("Asia/Phnom_Penh")
      .format("YYYY-MM-DD HH:mm:ss");
  }

  static phoneNumberMasking(number: string): string {
    const mask = "0" + number.substring(0, number.length - 4) + "xxxx";
    return mask.substring(0, 3) + " " + mask.substring(3, mask.length - 3);
  }

  static fullPhoneNumber(number: string): string {
    if (number[0] !== "+") return "+855" + number;
    return number;
  }

  static isBirthday(dob: string): boolean {
    let is_birthday = false;
    if (dob != null) {
      try {
        const from = moment(dob).add(-2, "days");
        const to = moment(dob).add(2, "days");
        is_birthday = moment
          .tz("Asia/Phnom_Penh")
          .isBetween(from, to, null, "[]");
      } catch (ex) {
        console.error(ex);
      }
    }
    return is_birthday;
  }

  static shuffle<T>(items: T[]): T[] {
    const array = [...items];

    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = array[i];
      array[i] = array[j];
      array[j] = temp;
    }

    return array;
  }

  static parseSafeJson(str: string | null | undefined) {
    if (!str) return {};
    try {
      const json = JSON.parse(str);
      return json;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      return {};
    }
  }

  static formatNumber = (n: number | undefined) => {
    if (!n) return n;
    return new Intl.NumberFormat("en-US", {
      style: "decimal",
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
      useGrouping: false,
    }).format(n);
  };

  static formatCurrencyKH = (n: number | undefined) => {
    if (!n) return "៛0";
    return new Intl.NumberFormat("km-KH", {
      style: "currency",
      currency: "KHR",
      minimumFractionDigits: 0,
    })
      .format(n)
      .replace("KHR", "៛");
  };

  /** Smallest riel note in circulation; KHR amounts are settled in steps of this. */
  static readonly KHR_ROUND_UNIT = 100;

  /**
   * Convert a USD amount the customer must pay into KHR, rounded UP to the
   * nearest ៛100 (e.g. $33.35 × 4100 = ៛136,735 → ៛136,800).
   * Use for totals, sub totals, grand totals and remaining balances.
   */
  static toKHR(usd: number, rate: number) {
    const khr = Math.round(Number(usd || 0) * Number(rate || 0) * 100) / 100;
    if (khr <= 0) return 0;
    return Math.ceil(khr / Formatter.KHR_ROUND_UNIT) * Formatter.KHR_ROUND_UNIT;
  }

  /**
   * Convert a USD amount given back to the customer into KHR, rounded DOWN to
   * the nearest ៛100 (a shop can't hand out less than a ៛100 note).
   */
  static toKHRChange(usd: number, rate: number) {
    const khr = Math.round(Number(usd || 0) * Number(rate || 0) * 100) / 100;
    if (khr <= 0) return 0;
    return (
      Math.floor(khr / Formatter.KHR_ROUND_UNIT) * Formatter.KHR_ROUND_UNIT
    );
  }

  /**
   * Change owed after payment, with the order due rounded up to ៛100.
   * An overpayment that only covers the ៛100 rounding gap (e.g. paying
   * ៛136,800 for a ៛136,735 bill) is not change: both values are 0.
   */
  static settleChange(receivedUsd: number, dueUsd: number, rate: number) {
    const rawUsd = Math.max(
      0,
      Math.round((Number(receivedUsd || 0) - Number(dueUsd || 0)) * 100) / 100,
    );
    if (!rate || rate <= 0) return { usd: rawUsd, khr: 0 };
    const receivedKhr =
      Math.round(Number(receivedUsd || 0) * Number(rate) * 100) / 100;
    const diff = receivedKhr - Formatter.toKHR(dueUsd, rate);
    const khr =
      diff <= 0
        ? 0
        : Math.floor(diff / Formatter.KHR_ROUND_UNIT) *
          Formatter.KHR_ROUND_UNIT;
    return { usd: khr === 0 ? 0 : rawUsd, khr };
  }

  /**
   * USD values to print for each payment line once the ៛100 rounding gap is
   * absorbed. Paying ៛131,900 for a $32.15 bill is $32.1707, but on the
   * receipt it settles to $32.15 so Received − Grand Total = Change.
   * The gap is taken from KHR payments first (they caused it), last first.
   */
  static settleReceivedUsd(
    lines: { usd: number; currency: string }[],
    dueUsd: number,
    changeUsd: number,
  ) {
    const usd = lines.map((l) => Number(l.usd || 0));
    const received = usd.reduce((a, b) => a + b, 0);
    let gap = Math.max(
      0,
      received - (Number(dueUsd || 0) + Number(changeUsd || 0)),
    );
    // Walked from the end: KHR lines (last first), then the others.
    const order = [
      ...lines.map((_, i) => i).filter((i) => lines[i].currency !== "KHR"),
      ...lines.map((_, i) => i).filter((i) => lines[i].currency === "KHR"),
    ];
    for (let k = order.length - 1; k >= 0 && gap > 0; k--) {
      const i = order[k];
      const take = Math.min(usd[i], gap);
      usd[i] -= take;
      gap -= take;
    }
    return { lines: usd, total: usd.reduce((a, b) => a + b, 0) };
  }

  static autoFormatDateInput(
    raw: string,
    format: string = "dd/MM/yyyy",
  ): string {
    const digits = raw.replace(/\D/g, "").slice(0, 8); // max 8 digits
    const separatorMatch = format.match(/[^A-Za-z]/g);
    const separator = separatorMatch ? separatorMatch[0] : "/";

    let result = "";
    let cursor = 0;

    // Day
    if (digits.length >= 1) {
      const day = digits.slice(cursor, cursor + 2);
      if (day.length === 2 && parseInt(day, 10) > 31) {
        return result; // invalid day
      }
      result += day;
      cursor += day.length;

      if (day.length === 2 && digits.length > cursor) {
        result += separator;
      }
    }

    // Month
    if (digits.length >= cursor + 1) {
      const month = digits.slice(cursor, cursor + 2);
      if (month.length === 2 && parseInt(month, 10) > 12) {
        return result; // invalid month
      }
      result += month;
      cursor += month.length;

      if (month.length === 2 && digits.length > cursor) {
        result += separator;
      }
    }

    // Year
    if (digits.length > cursor) {
      result += digits.slice(cursor);
    }

    return result;
  }

  static exchangeValue(value: number, currency: "USD" | "KHR", rate: number) {
    if (value === 0) {
      return {
        symbol: currency === "USD" ? "$" : "៛",
        amount: "0",
      };
    }

    if (currency === "USD") {
      return {
        symbol: "$",
        amount: (value / rate).toFixed(2),
      };
    }

    return {
      symbol: "៛",
      amount: new Intl.NumberFormat("km-KH", {
        style: "currency",
        currency: "KHR",
        minimumFractionDigits: 0,
      })
        .format(Formatter.toKHR(value, rate))
        .replace("KHR", ""),
    };
  }

  static async displayImage(
    urlString: string,
    hostname?: string,
  ): Promise<string> {
    const host =
      hostname ??
      (typeof window !== "undefined" ? window.location.hostname : undefined);

    if (!host) {
      return urlString;
    }

    const ipv4Regex = /^((25[0-5]|(2[0-4]|1\d|[1-9]|)\d)\.?\b){4}$/;
    const ipv6Regex =
      /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/;

    const isIPAddress = ipv4Regex.test(host) || ipv6Regex.test(host);

    const url = new URL(urlString);

    const urlIsIPAddress =
      ipv4Regex.test(url.hostname) || ipv6Regex.test(url.hostname);

    if (isIPAddress) {
      const uploadEndpoint = process.env.NEXT_PUBLIC_UPLOAD_ENDPOINT;

      if (!uploadEndpoint) {
        return urlString;
      }

      const newUrlString = `${uploadEndpoint}${url.pathname}`;

      try {
        const res = await fetch(newUrlString, { method: "HEAD" });
        if (res.ok) {
          return newUrlString;
        }
      } catch {
        // unreachable, fall through to original url
      }

      return urlString;
    }

    if (urlIsIPAddress) {
      const uploadDomain = process.env.NEXT_PULBIC_UPLOAD_DOMAIN;
      if (!uploadDomain) {
        return urlString;
      }

      const newUrlString = `${uploadDomain}${url.pathname}`;
      try {
        const res = await fetch(newUrlString, { method: "HEAD" });
        if (res.ok) {
          return newUrlString;
        }
      } catch {
        // unreachable, fall through to original url
      }

      return urlString;
    }

    return urlString;
  }
}
