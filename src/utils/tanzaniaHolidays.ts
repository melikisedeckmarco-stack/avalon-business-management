export type HolidayCategory = 'NATIONAL' | 'CHRISTIAN' | 'ISLAMIC';

export interface TanzaniaHolidayBanner {
  id: string;
  category: HolidayCategory;
  nameSw: string;
  nameEn: string;
  titleSw: string;
  titleEn: string;
  messageSw: string;
  messageEn: string;
  theme: 'GOLD' | 'EMERALD' | 'CRIMSON' | 'ROYAL';
  startsAtLabel: string;
  endsAtLabel: string;
}

export interface HolidaySchedulePreview {
  id: string;
  category: HolidayCategory;
  nameSw: string;
  nameEn: string;
  windowLabel: string;
  isActiveNow: boolean;
}

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function isWithinDayRange(dayKey: string, startKey: string, endKey: string): boolean {
  return dayKey >= startKey && dayKey <= endKey;
}

/**
 * Anonymous Gregorian Easter algorithm (valid for any year).
 */
export function getGregorianEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=March, 4=April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

interface IslamicYearDates {
  eidFitrStart: string;
  eidFitrEnd: string;
  eidAdhaStart: string;
  eidAdhaEnd: string;
  maulidStart: string;
  maulidEnd: string;
}

// Verified Tanzania / East Africa Islamic holiday windows (with 1-day eve/lunar buffer)
const ISLAMIC_DATES_BY_YEAR: Record<number, IslamicYearDates> = {
  2026: {
    eidFitrStart: '2026-03-20',
    eidFitrEnd: '2026-03-22',
    eidAdhaStart: '2026-05-27',
    eidAdhaEnd: '2026-05-28',
    maulidStart: '2026-08-25',
    maulidEnd: '2026-08-26',
  },
  2027: {
    eidFitrStart: '2027-03-09',
    eidFitrEnd: '2027-03-11',
    eidAdhaStart: '2027-05-16',
    eidAdhaEnd: '2027-05-18',
    maulidStart: '2027-08-14',
    maulidEnd: '2027-08-15',
  },
  2028: {
    eidFitrStart: '2028-02-26',
    eidFitrEnd: '2028-02-28',
    eidAdhaStart: '2028-05-04',
    eidAdhaEnd: '2028-05-06',
    maulidStart: '2028-08-02',
    maulidEnd: '2028-08-03',
  },
  2029: {
    eidFitrStart: '2029-02-14',
    eidFitrEnd: '2029-02-16',
    eidAdhaStart: '2029-04-23',
    eidAdhaEnd: '2029-04-25',
    maulidStart: '2029-07-23',
    maulidEnd: '2029-07-24',
  },
  2030: {
    eidFitrStart: '2030-02-03',
    eidFitrEnd: '2030-02-05',
    eidAdhaStart: '2030-04-12',
    eidAdhaEnd: '2030-04-14',
    maulidStart: '2030-07-12',
    maulidEnd: '2030-07-13',
  },
};

function getHijriMonthDayFallback(date: Date): { month: number; day: number } | null {
  try {
    const fmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', {
      month: 'numeric',
      day: 'numeric',
    });
    const parts = fmt.formatToParts(date);
    const month = Number(parts.find((p) => p.type === 'month')?.value || 0);
    const day = Number(parts.find((p) => p.type === 'day')?.value || 0);
    if (month > 0 && day > 0) return { month, day };
    return null;
  } catch {
    return null;
  }
}

export function getActiveTanzaniaHoliday(now: Date = new Date()): TanzaniaHolidayBanner | null {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const dayKey = toDayKey(now);

  // 1. Mwaka Mpya (Dec 30 – Jan 3)
  if ((month === 12 && day >= 30) || (month === 1 && day <= 3)) {
    const targetYear = month === 12 ? year + 1 : year;
    return {
      id: `new-year-${targetYear}`,
      category: 'NATIONAL',
      nameSw: `Mwaka Mpya ${targetYear}`,
      nameEn: `New Year ${targetYear}`,
      titleSw: `Heri ya Mwaka Mpya ${targetYear}!`,
      titleEn: `Happy New Year ${targetYear}!`,
      messageSw:
        'Asante kwa kuwa nasi! Endelea kufurahia huduma za Maduka, Wakala (Cash & Lipa Namba), na Wi-Fi ya kasi mwaka mzima.',
      messageEn:
        'Thank you for choosing AVALON! Enjoy fast online ordering, Money Services, and high-speed Wi-Fi all year long.',
      theme: 'GOLD',
      startsAtLabel: `30 Des ${targetYear - 1}`,
      endsAtLabel: `3 Jan ${targetYear}`,
    };
  }

  // 2. Mapinduzi ya Zanzibar (Jan 11 – Jan 12)
  if (month === 1 && (day === 11 || day === 12)) {
    return {
      id: `mapinduzi-${year}`,
      category: 'NATIONAL',
      nameSw: 'Siku ya Mapinduzi',
      nameEn: 'Zanzibar Revolution Day',
      titleSw: 'Heri ya Siku ya Mapinduzi Zanzibar!',
      titleEn: 'Happy Zanzibar Revolution Day!',
      messageSw:
        'Huduma zetu za Maduka, Wakala wa Fedha na Wi-Fi Hotspot ziko wazi kukuhudumia kwa ubora.',
      messageEn:
        'Our stores, financial agency desks, and Wi-Fi Hotspots are open to serve you.',
      theme: 'ROYAL',
      startsAtLabel: `11 Jan ${year}`,
      endsAtLabel: `12 Jan ${year}`,
    };
  }

  // 3. Karume Day (Apr 7)
  if (month === 4 && day === 7) {
    return {
      id: `karume-${year}`,
      category: 'NATIONAL',
      nameSw: 'Siku ya Karume',
      nameEn: 'Karume Day',
      titleSw: 'Kumbukumbu ya Siku ya Karume',
      titleEn: 'Sheikh Abeid Amani Karume Day',
      messageSw:
        'Tunaungana na Watanzania wote kuadhimisha Siku ya Karume. Huduma zetu zote zinaendelea kama kawaida.',
      messageEn:
        'Joining all Tanzanians in honoring Karume Day. All stores, Wakala & Wi-Fi services remain open.',
      theme: 'ROYAL',
      startsAtLabel: `7 Apr ${year}`,
      endsAtLabel: `7 Apr ${year}`,
    };
  }

  // 4. Muungano wa Tanzania (Apr 25 – Apr 26)
  if (month === 4 && (day === 25 || day === 26)) {
    return {
      id: `muungano-${year}`,
      category: 'NATIONAL',
      nameSw: 'Siku ya Muungano',
      nameEn: 'Tanzania Union Day',
      titleSw: 'Heri ya Siku ya Muungano wa Tanzania!',
      titleEn: 'Happy Tanzania Union Day!',
      messageSw:
        'Umoja ni nguvu! Agiza bidhaa, fanya miamala ya kifedha na unganisha Wi-Fi kwa haraka.',
      messageEn:
        'Celebrating Tanzania Union Day! Shop online, transact securely, and connect to fast Wi-Fi.',
      theme: 'EMERALD',
      startsAtLabel: `25 Apr ${year}`,
      endsAtLabel: `26 Apr ${year}`,
    };
  }

  // 5. Mei Mosi / Siku ya Wafanyakazi (May 1)
  if (month === 5 && day === 1) {
    return {
      id: `mei-mosi-${year}`,
      category: 'NATIONAL',
      nameSw: 'Mei Mosi (Wafanyakazi)',
      nameEn: 'International Workers Day',
      titleSw: 'Heri ya Siku ya Wafanyakazi (Mei Mosi)!',
      titleEn: 'Happy Labour Day (Mei Mosi)!',
      messageSw:
        'Tunathamini mchango wa kila mfanyakazi na mteja wetu. Huduma zote ziko wazi leo.',
      messageEn:
        'Celebrating hard work and dedication across Tanzania. All AVALON services are open today.',
      theme: 'ROYAL',
      startsAtLabel: `1 May ${year}`,
      endsAtLabel: `1 May ${year}`,
    };
  }

  // 6. Saba Saba (Jul 6 – Jul 7)
  if (month === 7 && (day === 6 || day === 7)) {
    return {
      id: `sabasaba-${year}`,
      category: 'NATIONAL',
      nameSw: 'Saba Saba (Biashara)',
      nameEn: 'Saba Saba Trade Fair Day',
      titleSw: 'Heri ya Sikukuu ya Biashara (Saba Saba)!',
      titleEn: 'Happy Saba Saba Trade Day!',
      messageSw:
        'Biashara ya kisasa! Agiza bidhaa mtandaoni na pata huduma za kifedha na Wi-Fi kwa urahisi.',
      messageEn:
        'Empowering modern trade! Order products online or visit our branches and Wi-Fi zones.',
      theme: 'GOLD',
      startsAtLabel: `6 Jul ${year}`,
      endsAtLabel: `7 Jul ${year}`,
    };
  }

  // 7. Nane Nane (Aug 7 – Aug 8)
  if (month === 8 && (day === 7 || day === 8)) {
    return {
      id: `nanenane-${year}`,
      category: 'NATIONAL',
      nameSw: 'Nane Nane (Wakulima)',
      nameEn: 'Nane Nane Farmers Day',
      titleSw: 'Heri ya Sikukuu ya Wakulima (Nane Nane)!',
      titleEn: 'Happy Nane Nane Farmers Day!',
      messageSw:
        'Tunawapongeza wakulima na wafanyabiashara wote. Maduka yetu, Wakala na Wi-Fi viko wazi.',
      messageEn:
        'Honoring Tanzania’s farmers and entrepreneurs. All AVALON stores, Wakala & Wi-Fi zones are open.',
      theme: 'EMERALD',
      startsAtLabel: `7 Aug ${year}`,
      endsAtLabel: `8 Aug ${year}`,
    };
  }

  // 8. Nyerere Day (Oct 14)
  if (month === 10 && day === 14) {
    return {
      id: `nyerere-${year}`,
      category: 'NATIONAL',
      nameSw: 'Nyerere Day',
      nameEn: 'Mwalimu Nyerere Day',
      titleSw: 'Kumbukumbu ya Baba wa Taifa (Nyerere Day)',
      titleEn: 'Mwalimu Julius K. Nyerere Day',
      messageSw:
        'Tunakumbuka urithi wa amani na umoja wa Taifa letu. Huduma zetu zote zinaendelea leo.',
      messageEn:
        'Remembering the legacy of Mwalimu Nyerere. All stores, financial desks & Wi-Fi remain available.',
      theme: 'ROYAL',
      startsAtLabel: `14 Oct ${year}`,
      endsAtLabel: `14 Oct ${year}`,
    };
  }

  // 9. Uhuru wa Tanzania (Dec 8 – Dec 9)
  if (month === 12 && (day === 8 || day === 9)) {
    return {
      id: `uhuru-${year}`,
      category: 'NATIONAL',
      nameSw: 'Siku ya Uhuru',
      nameEn: 'Tanzania Independence Day',
      titleSw: 'Heri ya Siku ya Uhuru wa Tanzania!',
      titleEn: 'Happy Tanzania Independence Day!',
      messageSw:
        'Miaka ya Uhuru na Maendeleo! Karibu uhudumiwe haraka kwenye Maduka, Wakala na Wi-Fi ya AVALON.',
      messageEn:
        'Celebrating Tanzania Independence Day! Enjoy fast service across AVALON Stores, Wakala & Wi-Fi.',
      theme: 'EMERALD',
      startsAtLabel: `8 Dec ${year}`,
      endsAtLabel: `9 Dec ${year}`,
    };
  }

  // 10. Krismasi & Boxing Day (Dec 23 – Dec 26)
  if (month === 12 && day >= 23 && day <= 26) {
    return {
      id: `christmas-${year}`,
      category: 'CHRISTIAN',
      nameSw: 'Krismasi & Boxing Day',
      nameEn: 'Christmas & Boxing Day',
      titleSw: 'Heri ya Krismasi Njema!',
      titleEn: 'Merry Christmas & Happy Holidays!',
      messageSw:
        'Tunakutakia sikukuu njema yenye amani na furaha! Huduma za Agiza Bidhaa, Wakala na Wi-Fi ziko wazi.',
      messageEn:
        'Wishing you peace and joy this Christmas! Storefront orders, Wakala & Wi-Fi Hotspot are open.',
      theme: 'CRIMSON',
      startsAtLabel: `23 Dec ${year}`,
      endsAtLabel: `26 Dec ${year}`,
    };
  }

  // 11. Pasaka (Good Friday through Easter Monday — computed dynamically for any year)
  const easterSunday = getGregorianEasterSunday(year);
  const goodFridayKey = toDayKey(addDays(easterSunday, -2));
  const easterMondayKey = toDayKey(addDays(easterSunday, 1));
  if (isWithinDayRange(dayKey, goodFridayKey, easterMondayKey)) {
    return {
      id: `pasaka-${year}`,
      category: 'CHRISTIAN',
      nameSw: 'Ijumaa Kuu & Pasaka',
      nameEn: 'Good Friday & Easter',
      titleSw: 'Heri ya Sikukuu ya Pasaka Njema!',
      titleEn: 'Happy Easter Holidays!',
      messageSw:
        'Tunakutakia Pasaka njema yenye baraka! Endelea kufurahia huduma zetu za Maduka, Wakala na Wi-Fi.',
      messageEn:
        'Wishing you a blessed Easter weekend! Stores, Wakala desks & Wi-Fi Hotspots are ready for you.',
      theme: 'GOLD',
      startsAtLabel: goodFridayKey,
      endsAtLabel: easterMondayKey,
    };
  }

  // 12. Sikukuu za Kiislamu (Eid el-Fitr, Eid el-Adha, Maulid)
  const islamic = ISLAMIC_DATES_BY_YEAR[year];
  let activeIslamicType: 'EID_FITR' | 'EID_ADHA' | 'MAULID' | null = null;
  let islStart = '';
  let islEnd = '';

  if (islamic) {
    if (isWithinDayRange(dayKey, islamic.eidFitrStart, islamic.eidFitrEnd)) {
      activeIslamicType = 'EID_FITR';
      islStart = islamic.eidFitrStart;
      islEnd = islamic.eidFitrEnd;
    } else if (isWithinDayRange(dayKey, islamic.eidAdhaStart, islamic.eidAdhaEnd)) {
      activeIslamicType = 'EID_ADHA';
      islStart = islamic.eidAdhaStart;
      islEnd = islamic.eidAdhaEnd;
    } else if (isWithinDayRange(dayKey, islamic.maulidStart, islamic.maulidEnd)) {
      activeIslamicType = 'MAULID';
      islStart = islamic.maulidStart;
      islEnd = islamic.maulidEnd;
    }
  } else {
    const hijri = getHijriMonthDayFallback(now);
    if (hijri) {
      if (hijri.month === 10 && (hijri.day === 1 || hijri.day === 2)) {
        activeIslamicType = 'EID_FITR';
      } else if (hijri.month === 12 && (hijri.day === 10 || hijri.day === 11)) {
        activeIslamicType = 'EID_ADHA';
      } else if (hijri.month === 3 && hijri.day === 12) {
        activeIslamicType = 'MAULID';
      }
      islStart = dayKey;
      islEnd = dayKey;
    }
  }

  if (activeIslamicType === 'EID_FITR') {
    return {
      id: `eid-fitr-${year}`,
      category: 'ISLAMIC',
      nameSw: 'Eid el-Fitr',
      nameEn: 'Eid al-Fitr',
      titleSw: 'Eid Mubarak! Heri ya Eid el-Fitr!',
      titleEn: 'Eid Mubarak! Happy Eid al-Fitr!',
      messageSw:
        'Tunawatakia Eid njema yenye furaha na baraka tele. Maduka, Wakala na Wi-Fi ziko wazi kukuhudumia.',
      messageEn:
        'Wishing you joy and blessings on Eid al-Fitr! Stores, Wakala desks & Wi-Fi zones are open.',
      theme: 'EMERALD',
      startsAtLabel: islStart,
      endsAtLabel: islEnd,
    };
  }

  if (activeIslamicType === 'EID_ADHA') {
    return {
      id: `eid-adha-${year}`,
      category: 'ISLAMIC',
      nameSw: 'Eid el-Adha',
      nameEn: 'Eid al-Adha',
      titleSw: 'Eid Mubarak! Heri ya Eid el-Adha!',
      titleEn: 'Eid Mubarak! Happy Eid al-Adha!',
      messageSw:
        'Tunakutakia sikukuu njema ya Eid el-Adha! Huduma zetu zote zinaendelea kwa ubora na uaminifu.',
      messageEn:
        'Warm wishes on Eid al-Adha! All AVALON shops, financial services & Wi-Fi remain open.',
      theme: 'EMERALD',
      startsAtLabel: islStart,
      endsAtLabel: islEnd,
    };
  }

  if (activeIslamicType === 'MAULID') {
    return {
      id: `maulid-${year}`,
      category: 'ISLAMIC',
      nameSw: 'Sikukuu ya Maulid',
      nameEn: 'Maulid Day',
      titleSw: 'Heri ya Sikukuu ya Maulid!',
      titleEn: 'Happy Maulid Day!',
      messageSw:
        'Tunakutakia maadhimisho mema ya Maulid yenye amani. Huduma zetu zote ziko wazi leo.',
      messageEn:
        'Wishing you a peaceful Maulid Day! Our stores, Wakala & Wi-Fi Hotspot remain open.',
      theme: 'EMERALD',
      startsAtLabel: islStart,
      endsAtLabel: islEnd,
    };
  }

  return null;
}

export function getTanzaniaHolidaySchedule(now: Date = new Date()): HolidaySchedulePreview[] {
  const year = now.getFullYear();
  const active = getActiveTanzaniaHoliday(now);
  const easterSunday = getGregorianEasterSunday(year);
  const goodFriday = toDayKey(addDays(easterSunday, -2));
  const easterMonday = toDayKey(addDays(easterSunday, 1));
  const isl = ISLAMIC_DATES_BY_YEAR[year];
  const nextYear = now.getMonth() === 11 && now.getDate() >= 30 ? year + 1 : year;

  const list: HolidaySchedulePreview[] = [
    {
      id: `new-year-${nextYear}`,
      category: 'NATIONAL',
      nameSw: `Mwaka Mpya (${nextYear})`,
      nameEn: `New Year (${nextYear})`,
      windowLabel: '30 Des – 3 Jan',
      isActiveNow: active?.id === `new-year-${nextYear}`,
    },
    {
      id: `mapinduzi-${year}`,
      category: 'NATIONAL',
      nameSw: 'Mapinduzi ya Zanzibar',
      nameEn: 'Zanzibar Revolution Day',
      windowLabel: '11 – 12 Jan',
      isActiveNow: active?.id === `mapinduzi-${year}`,
    },
    {
      id: `eid-fitr-${year}`,
      category: 'ISLAMIC',
      nameSw: 'Eid el-Fitr',
      nameEn: 'Eid al-Fitr',
      windowLabel: isl ? `${isl.eidFitrStart} → ${isl.eidFitrEnd}` : 'Kalenda ya Mwezi (Shawwal)',
      isActiveNow: active?.id === `eid-fitr-${year}`,
    },
    {
      id: `karume-${year}`,
      category: 'NATIONAL',
      nameSw: 'Siku ya Karume',
      nameEn: 'Karume Day',
      windowLabel: '7 Apr',
      isActiveNow: active?.id === `karume-${year}`,
    },
    {
      id: `pasaka-${year}`,
      category: 'CHRISTIAN',
      nameSw: 'Ijumaa Kuu & Pasaka',
      nameEn: 'Good Friday & Easter',
      windowLabel: `${goodFriday} → ${easterMonday}`,
      isActiveNow: active?.id === `pasaka-${year}`,
    },
    {
      id: `muungano-${year}`,
      category: 'NATIONAL',
      nameSw: 'Siku ya Muungano',
      nameEn: 'Union Day',
      windowLabel: '25 – 26 Apr',
      isActiveNow: active?.id === `muungano-${year}`,
    },
    {
      id: `mei-mosi-${year}`,
      category: 'NATIONAL',
      nameSw: 'Mei Mosi (Wafanyakazi)',
      nameEn: 'Labour Day',
      windowLabel: '1 May',
      isActiveNow: active?.id === `mei-mosi-${year}`,
    },
    {
      id: `eid-adha-${year}`,
      category: 'ISLAMIC',
      nameSw: 'Eid el-Adha (Kuchinja)',
      nameEn: 'Eid al-Adha',
      windowLabel: isl ? `${isl.eidAdhaStart} → ${isl.eidAdhaEnd}` : 'Kalenda ya Mwezi (Dhul-Hijjah)',
      isActiveNow: active?.id === `eid-adha-${year}`,
    },
    {
      id: `sabasaba-${year}`,
      category: 'NATIONAL',
      nameSw: 'Saba Saba (Biashara)',
      nameEn: 'Saba Saba Day',
      windowLabel: '6 – 7 Jul',
      isActiveNow: active?.id === `sabasaba-${year}`,
    },
    {
      id: `nanenane-${year}`,
      category: 'NATIONAL',
      nameSw: 'Nane Nane (Wakulima)',
      nameEn: 'Nane Nane Day',
      windowLabel: '7 – 8 Aug',
      isActiveNow: active?.id === `nanenane-${year}`,
    },
    {
      id: `maulid-${year}`,
      category: 'ISLAMIC',
      nameSw: 'Sikukuu ya Maulid',
      nameEn: 'Maulid Day',
      windowLabel: isl ? `${isl.maulidStart} → ${isl.maulidEnd}` : 'Kalenda ya Mwezi (Rabi al-Awwal)',
      isActiveNow: active?.id === `maulid-${year}`,
    },
    {
      id: `nyerere-${year}`,
      category: 'NATIONAL',
      nameSw: 'Nyerere Day',
      nameEn: 'Nyerere Day',
      windowLabel: '14 Oct',
      isActiveNow: active?.id === `nyerere-${year}`,
    },
    {
      id: `uhuru-${year}`,
      category: 'NATIONAL',
      nameSw: 'Siku ya Uhuru',
      nameEn: 'Independence Day',
      windowLabel: '8 – 9 Dec',
      isActiveNow: active?.id === `uhuru-${year}`,
    },
    {
      id: `christmas-${year}`,
      category: 'CHRISTIAN',
      nameSw: 'Krismasi & Boxing Day',
      nameEn: 'Christmas & Boxing Day',
      windowLabel: '23 – 26 Dec',
      isActiveNow: active?.id === `christmas-${year}`,
    },
  ];

  return list;
}
