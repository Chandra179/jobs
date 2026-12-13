package processor

import (
	_ "embed"
	"encoding/json"
	"regexp"
	"strings"
)

//go:embed roles.json
var roleDefinitions []byte

//go:embed role-skills.json
var extraSkills []byte

type namedPattern struct {
	name    string
	pattern *regexp.Regexp
}

var roles, roleSkills []namedPattern
var separators = regexp.MustCompile("[^a-z0-9]+")

func init() {
	var definitions [][2]string
	if err := json.Unmarshal(roleDefinitions, &definitions); err != nil {
		panic(err)
	}
	for _, pair := range definitions {
		roles = append(roles, namedPattern{pair[0], regexp.MustCompile(`\b(?:` + pair[1] + `)\b`)})
	}
	var extra map[string]string
	if err := json.Unmarshal(extraSkills, &extra); err != nil {
		panic(err)
	}
	for name, pattern := range extra {
		flags := "(?i)"
		if name == "Excel" {
			flags = ""
		}
		roleSkills = append(roleSkills, namedPattern{name, regexp.MustCompile(flags + `\b(?:` + pattern + `)\b`)})
	}
}

func roleName(title string) string {
	title, _, _ = strings.Cut(title, " @ ")
	normalized := separators.ReplaceAllString(strings.ToLower(title), " ")
	for _, role := range roles {
		if role.pattern.MatchString(normalized) {
			return role.name
		}
	}
	return ""
}

type roleSummary struct {
	Posts    int            `json:"posts"`
	Analyzed int            `json:"analyzed"`
	Skills   map[string]int `json:"skill_counts"`
}
