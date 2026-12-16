// Package processor extracts and stores hiring signals from normalized postings.
package processor

import (
	"regexp"
	"strings"

	"github.com/Chandra179/jobs/server/internal/aggregator"
	"github.com/Chandra179/jobs/server/internal/jobanalysis"
)

const SoftwareEngineer = "software-engineer"
const AllJobs = "all"

var softwareEngineerTitle = regexp.MustCompile(`(?i)\b(?:software engineers?|swe)\b`)

var skillPatterns = []struct {
	pattern *regexp.Regexp
	name    string
}{
	{regexp.MustCompile(`(?i)\b(?:aws|amazon web services)\b`), "AWS"},
	{regexp.MustCompile(`(?i)\b(?:microsoft )?azure\b`), "Azure"},
	{regexp.MustCompile(`(?i)\bc#(?:$|[^\p{L}\p{N}_])`), "C#"},
	{regexp.MustCompile(`(?i)\bc\+\+(?:$|[^\p{L}\p{N}_])`), "C++"},
	{regexp.MustCompile(`(?i)\bdocker\b`), "Docker"},
	{regexp.MustCompile(`(?i)\b(?:gcp|google cloud(?: platform)?)\b`), "Google Cloud"},
	{regexp.MustCompile(`(?i)\b(?:golang|go (?:programming|language)|(?:written in|experience (?:with|in)) go)\b`), "Go"},
	{regexp.MustCompile(`(?i)\bjava\b`), "Java"},
	{regexp.MustCompile(`(?i)\bjavascript\b`), "JavaScript"},
	{regexp.MustCompile(`(?i)\bkafka\b`), "Kafka"},
	{regexp.MustCompile(`(?i)\b(?:kubernetes|k8s)\b`), "Kubernetes"},
	{regexp.MustCompile(`(?i)\bmysql\b`), "MySQL"},
	{regexp.MustCompile(`(?i)\bpostgres(?:ql)?\b`), "PostgreSQL"},
	{regexp.MustCompile(`(?i)\bpython\b`), "Python"},
	{regexp.MustCompile(`\b(?:React|(?i:react\.?js))\b`), "React"},
	{regexp.MustCompile(`(?i)\bredis\b`), "Redis"},
	{regexp.MustCompile(`(?i)\bsql\b`), "SQL"},
	{regexp.MustCompile(`(?i)\bterraform\b`), "Terraform"},
	{regexp.MustCompile(`(?i)\btypescript\b`), "TypeScript"},
}

type PostingSignals struct {
	Responsibilities            map[string]string `json:"responsibilities,omitempty"`
	Skills                      []string          `json:"skills,omitempty"`
	HasDescription              bool              `json:"has_description"`
	HasResponsibilityCandidates bool              `json:"has_responsibility_candidates"`
}

// Process extracts distinct skill mentions and one source excerpt per responsibility theme.
func Process(job aggregator.Job) PostingSignals {
	return extract(job, false)
}

func extract(job aggregator.Job, byRole bool) PostingSignals {
	text := job.DescriptionSections
	if text == "" {
		text = job.Description
	}
	if strings.Contains(text, "<") || strings.Contains(text, "&lt;") {
		text = aggregator.DescriptionBlocks(text)
	}
	result := PostingSignals{HasDescription: strings.TrimSpace(text) != ""}
	if !result.HasDescription {
		return result
	}
	for _, skill := range skillPatterns {
		if skill.pattern.MatchString(text) {
			result.Skills = append(result.Skills, strings.ReplaceAll(strings.ToLower(skill.name), " ", "-"))
		}
	}
	if byRole {
		for _, skill := range roleSkills {
			if skill.pattern.MatchString(text) {
				result.Skills = append(result.Skills, skill.name)
			}
		}
		return result
	}
	analysis := job.Analysis
	if analysis == nil {
		extracted := jobanalysis.Extract(text)
		analysis = &extracted
	}
	result.HasResponsibilityCandidates = len(analysis.Duties) > 0
	for _, clause := range analysis.Duties {
		for _, theme := range responsibilityThemes {
			if _, matched := result.Responsibilities[theme.key]; matched {
				continue
			}
			if span := theme.pattern.FindStringIndex(clause); span != nil {
				if result.Responsibilities == nil {
					result.Responsibilities = make(map[string]string)
				}
				result.Responsibilities[theme.key] = excerpt(clause, span[0])
			}
		}
	}
	return result
}
