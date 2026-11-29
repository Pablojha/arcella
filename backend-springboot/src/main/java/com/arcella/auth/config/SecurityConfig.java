package com.arcella.auth.config;

import com.arcella.auth.security.InternalRequestFilter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

/**
 * Who may call this service at all. Only the Node backend, which signs each request (InternalRequestFilter), reaches
 * /internal; health probes are open and reveal nothing; everything else is refused.
 *
 * CSRF protection is off here on purpose: no browser ever talks to this service, there are no cookies or sessions, and
 * every request carries a fresh HMAC signature. CSRF is enforced in Node, where the browser's cookies arrive.
 */
@Configuration
public class SecurityConfig {

  /** No one signs in to this service itself, so Spring Security's generated default user is never created. */
  @Bean
  UserDetailsService noUsers() {
    return username -> {
      throw new UsernameNotFoundException("This service has no users of its own");
    };
  }

  @Bean
  SecurityFilterChain filterChain(HttpSecurity http, AuthProperties properties) throws Exception {
    return http
        .csrf(csrf -> csrf.disable())
        .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .httpBasic(basic -> basic.disable())
        .formLogin(form -> form.disable())
        .logout(logout -> logout.disable())
        .requestCache(cache -> cache.disable())
        .authorizeHttpRequests(rules -> rules
            .requestMatchers("/actuator/health", "/actuator/health/**").permitAll()
            .requestMatchers("/internal/**").hasRole(InternalRequestFilter.ROLE)
            .anyRequest().denyAll())
        .addFilterBefore(new InternalRequestFilter(properties.internalSecret()), UsernamePasswordAuthenticationFilter.class)
        .exceptionHandling(errors -> errors
            .authenticationEntryPoint((request, response, failure) -> reply(response, 401, "Not allowed"))
            .accessDeniedHandler((request, response, failure) -> reply(response, 403, "Not allowed")))
        .headers(headers -> headers.contentSecurityPolicy(csp -> csp.policyDirectives("default-src 'none'; frame-ancestors 'none'")))
        .build();
  }

  private static void reply(jakarta.servlet.http.HttpServletResponse response, int status, String message) throws java.io.IOException {
    response.setStatus(status);
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    response.getWriter().write("{\"message\":\"" + message + "\"}");
  }
}
