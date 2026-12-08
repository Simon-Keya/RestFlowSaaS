package originpolicy

import (
	"net/http"
	"strings"

	"github.com/restflow/api-go/internal/config"
)

type Policy struct {
	Origins  []string
	AllowAll bool
}

func FromConfig(cors config.CORSConfig) Policy {
	return Policy{Origins: append([]string(nil), cors.Origins...), AllowAll: cors.AllowAll}
}

func (p Policy) IsAllowed(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	if p.AllowAll {
		return true
	}
	for _, allowed := range p.Origins {
		if strings.TrimSpace(allowed) == origin {
			return true
		}
	}
	return false
}
