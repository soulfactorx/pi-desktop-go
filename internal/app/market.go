package app

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/soulfactorx/pi-desktop-go/internal/outbound"
)

// The packages others made for Pi are on npm, with the keyword pi-package.
// This machine looks them up, for the others too.

type MarketPackage struct {
	Name        string `json:"name"`
	Version     string `json:"version"`
	Description string `json:"description,omitempty"`
	Publisher   string `json:"publisher,omitempty"`
	Updated     string `json:"updated,omitempty"`
	Downloads   int    `json:"downloads,omitempty"` // in a month
}

type MarketPage struct {
	Total    int             `json:"total"`
	Packages []MarketPackage `json:"packages"`
}

// MarketDetail is what one should know before installing.
type MarketDetail struct {
	Name       string   `json:"name"`
	Version    string   `json:"version"`
	License    string   `json:"license,omitempty"`
	Repository string   `json:"repository,omitempty"`
	Readme     string   `json:"readme,omitempty"`
	Versions   []string `json:"versions,omitempty"` // the newest first, without those being tried out
	Kinds      []string `json:"kinds,omitempty"`    // what it says it has; empty: it does not say
	Scripts    bool     `json:"scripts,omitempty"`
}

const longestReadme = 60_000

var plainVersion = regexp.MustCompile(`^\d+\.\d+\.\d+$`)

// SearchPackages finds packages, twenty from a place on.
func (a *App) SearchPackages(query string, from int) (MarketPage, error) {
	var found struct {
		Total   int `json:"total"`
		Objects []struct {
			Package struct {
				Name        string `json:"name"`
				Version     string `json:"version"`
				Description string `json:"description"`
				Date        string `json:"date"`
				Publisher   struct {
					Username string `json:"username"`
				} `json:"publisher"`
			} `json:"package"`
			Downloads struct {
				Monthly int `json:"monthly"`
			} `json:"downloads"`
		} `json:"objects"`
	}
	q := url.Values{"text": {"keywords:pi-package " + query}, "from": {strconv.Itoa(max(0, from))}, "size": {"20"}}
	if err := npm("/-/v1/search?"+q.Encode(), &found); err != nil {
		return MarketPage{}, err
	}
	page := MarketPage{Total: found.Total, Packages: []MarketPackage{}}
	for _, o := range found.Objects {
		p := o.Package
		page.Packages = append(page.Packages, MarketPackage{p.Name, p.Version, p.Description, p.Publisher.Username, p.Date, o.Downloads.Monthly})
	}
	return page, nil
}

// PackageDetail reads about one package.
func (a *App) PackageDetail(name string) (MarketDetail, error) {
	var doc struct {
		Readme   string            `json:"readme"`
		Tags     map[string]string `json:"dist-tags"`
		Versions map[string]struct {
			License    any               `json:"license"`
			Repository any               `json:"repository"`
			Pi         any               `json:"pi"`
			Scripts    map[string]string `json:"scripts"`
		} `json:"versions"`
	}
	if err := npm("/"+url.PathEscape(name), &doc); err != nil {
		return MarketDetail{}, err
	}
	d := MarketDetail{Name: name, Version: doc.Tags["latest"], Readme: doc.Readme}
	if r := []rune(d.Readme); len(r) > longestReadme {
		d.Readme = string(r[:longestReadme]) + "\n\n…"
	}
	for v := range doc.Versions {
		if plainVersion.MatchString(v) {
			d.Versions = append(d.Versions, v)
		}
	}
	slices.SortFunc(d.Versions, func(x, y string) int { return slices.Compare(numbers(y), numbers(x)) })
	d.Versions = d.Versions[:min(len(d.Versions), 100)]
	v := doc.Versions[d.Version]
	d.License, _ = v.License.(string)
	d.Repository, _ = v.Repository.(string)
	if r, ok := v.Repository.(map[string]any); ok {
		d.Repository, _ = r["url"].(string)
	}
	has, _ := v.Pi.(map[string]any)
	for _, kind := range []string{"extensions", "skills", "prompts", "themes"} {
		if list, _ := has[kind].([]any); len(list) > 0 {
			d.Kinds = append(d.Kinds, kind)
		}
	}
	for _, s := range []string{"preinstall", "install", "postinstall"} {
		d.Scripts = d.Scripts || v.Scripts[s] != ""
	}
	return d, nil
}

// numbers are those of a version, to compare.
func numbers(version string) []int {
	var n []int
	for part := range strings.SplitSeq(version, ".") {
		v, _ := strconv.Atoi(part)
		n = append(n, v)
	}
	return n
}

func npm(path string, into any) error {
	r, err := outbound.Client(quick).Get(outbound.Registry() + path)
	if err != nil {
		return errors.New("npm에 연결하지 못했습니다: " + err.Error())
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return errors.New("npm이 답하지 못했습니다: " + r.Status)
	}
	return json.NewDecoder(http.MaxBytesReader(nil, r.Body, 50<<20)).Decode(into)
}
