package com.centinel.finai.purchase;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.sql.Connection;

/**
 * Ensures purchase_requests text columns are widened beyond Hibernate's default VARCHAR(255)
 * on existing PostgreSQL databases where ddl-auto=update does not automatically alter column types.
 */
@Component
public class PurchaseRequestSchemaInitializer implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(PurchaseRequestSchemaInitializer.class);

    private final JdbcTemplate jdbcTemplate;
    private final DataSource dataSource;

    public PurchaseRequestSchemaInitializer(JdbcTemplate jdbcTemplate, DataSource dataSource) {
        this.jdbcTemplate = jdbcTemplate;
        this.dataSource = dataSource;
    }

    @Override
    public void run(ApplicationArguments args) {
        try (Connection conn = dataSource.getConnection()) {
            String product = conn.getMetaData().getDatabaseProductName();
            if (product != null && product.toLowerCase().contains("postgresql")) {
                jdbcTemplate.execute("ALTER TABLE purchase_requests ALTER COLUMN site_domain TYPE VARCHAR(500)");
                jdbcTemplate.execute("ALTER TABLE purchase_requests ALTER COLUMN item_name TYPE TEXT");
                jdbcTemplate.execute("ALTER TABLE purchase_requests ALTER COLUMN note TYPE TEXT");
                log.info("Verified purchase_requests column types (site_domain VARCHAR(500), item_name TEXT, note TEXT)");
            }
        } catch (Exception ex) {
            log.warn("Could not widen purchase_requests columns at startup: {}", ex.getMessage());
        }
    }
}
