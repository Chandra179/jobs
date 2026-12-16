package processor

import (
	_ "embed"
	"encoding/json"
	"regexp"
	"strings"
)

//go:embed qualification-themes.json
var qualificationRules []byte

var qualificationThemes = loadQualificationThemes()

func loadQualificationThemes() []themePattern {
	var rules [][3]string
	if err := json.Unmarshal(qualificationRules, &rules); err != nil {
		panic(err)
	}
	themes := make([]themePattern, 0, len(rules)+len(skillPatterns))
	for _, skill := range skillPatterns {
		themes = append(themes, themePattern{key: strings.ReplaceAll(strings.ToLower(skill.name), " ", "-"), pattern: skill.pattern})
	}
	for _, rule := range rules {
		themes = append(themes, themePattern{key: rule[0], pattern: regexp.MustCompile("(?i)" + rule[2])})
	}
	return themes
}
