const platformNames: Record<string, string> = {
  arbeitnow: "Arbeitnow", ashby: "Ashby", "awesome-jobs-vietnam": "Awesome Jobs Vietnam",
  "fungsi-id": "Fungsi.id", germantechjobs: "GermanTechJobs", greenhouse: "Greenhouse", "hacker-news": "Hacker News",
  himalayas: "Himalayas", jobicy: "Jobicy", jooble: "Jooble Indonesia", jsearch: "JSearch Indonesia", lever: "Lever",
  "python-jobs": "Python.org Jobs", recruitee: "Recruitee", remotive: "Remotive",
  "remote-ok": "Remote OK", smartrecruiters: "SmartRecruiters", swissdevjobs: "SwissDevJobs",
  "taiwan-frontend-jobs": "Taiwan Front-End Community", tokyodev: "TokyoDev",
  "we-work-remotely": "We Work Remotely", workable: "Workable", "working-nomads": "Working Nomads",
}

export function platformName(id: string) {
  return Object.hasOwn(platformNames, id) ? platformNames[id] : id
}
